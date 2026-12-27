import express from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { verifyAuth, verifyRole } from "../middlewares/auth.middleware.js";

const router = express.Router();

// Helper to attach vendor info to services
const attachVendorInfo = async (services) => {
  const db = getDB();
  const usersCollection = db.collection("user");
  const vendorIds = [...new Set(services.map((s) => s.vendorId).filter(Boolean))];

  const vendors = await usersCollection
    .find({
      $or: [
        { id: { $in: vendorIds } },
        {
          _id: {
            $in: vendorIds
              .filter((id) => ObjectId.isValid(id))
              .map((id) => new ObjectId(id)),
          },
        },
      ],
    })
    .project({ name: 1, email: 1, image: 1, businessName: 1, subscriptionPlan: 1, id: 1 })
    .toArray();

  const vendorMap = {};
  for (const v of vendors) {
    const key = v.id || v._id.toString();
    vendorMap[key] = {
      id: key,
      name: v.name,
      email: v.email,
      image: v.image || "",
      businessName: v.businessName || v.name,
      subscriptionPlan: v.subscriptionPlan || "free",
    };
  }

  return services.map((s) => ({
    ...s,
    _id: s._id.toString(),
    vendor: vendorMap[s.vendorId] || null,
  }));
};

// Public: Browse approved & active services (with search, filter, sort)
router.get("/", async (req, res) => {
  try {
    const { search, category, location, sort, limit } = req.query;
    const db = getDB();
    const filter = { status: "Approved" };

    if (search && search.trim()) {
      filter.serviceName = { $regex: search.trim(), $options: "i" };
    }
    if (category && category !== "All") {
      filter.category = category;
    }
    if (location && location.trim()) {
      filter.location = { $regex: location.trim(), $options: "i" };
    }

    let sortOption = { createdAt: -1 };
    if (sort === "price_asc") sortOption = { price: 1 };
    if (sort === "price_desc") sortOption = { price: -1 };

    let cursor = db.collection("services").find(filter).sort(sortOption);
    if (limit && Number(limit) > 0) {
      cursor = cursor.limit(Number(limit));
    }

    const services = await cursor.toArray();
    const enriched = await attachVendorInfo(services);

    res.json({ success: true, services: enriched });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to fetch services" });
  }
});

// Vendor: Get my own services
router.get("/vendor/mine", verifyAuth, verifyRole("vendor"), async (req, res) => {
  try {
    const db = getDB();
    const services = await db
      .collection("services")
      .find({ vendorId: req.user.id })
      .sort({ createdAt: -1 })
      .toArray();

    res.json({
      success: true,
      services: services.map((s) => ({ ...s, _id: s._id.toString() })),
    });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to fetch vendor services" });
  }
});

// Private: Get single service details
router.get("/:id", verifyAuth, async (req, res) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid service ID" });
    }

    const db = getDB();
    const service = await db.collection("services").findOne({ _id: new ObjectId(id) });
    if (!service) {
      return res.status(404).json({ success: false, message: "Service not found" });
    }

    const [enriched] = await attachVendorInfo([service]);
    res.json({ success: true, service: enriched });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to fetch service details" });
  }
});

// Vendor: Add new service (Free plan max 3 active/pending services)
router.post("/", verifyAuth, verifyRole("vendor"), async (req, res) => {
  try {
    const { serviceName, category, description, price, location, images } = req.body;

    if (!serviceName || !category || !description || !price || !location) {
      return res.status(400).json({
        success: false,
        message: "All required fields must be provided",
      });
    }

    const numericPrice = Number(price);
    if (isNaN(numericPrice) || numericPrice <= 0) {
      return res.status(400).json({
        success: false,
        message: "Price must be a positive number",
      });
    }

    const db = getDB();
    const isPremium = req.user.subscriptionPlan === "premium";

    if (!isPremium) {
      const activeCount = await db.collection("services").countDocuments({
        vendorId: req.user.id,
        status: { $in: ["Pending", "Approved"] },
      });
      if (activeCount >= 3) {
        return res.status(403).json({
          success: false,
          message: "Free plan allows a maximum of 3 active services. Please upgrade to Premium.",
        });
      }
    }

    const imageList = Array.isArray(images)
      ? images.filter(Boolean)
      : images
      ? [images]
      : [];

    const newService = {
      vendorId: req.user.id,
      serviceName: serviceName.trim(),
      category: category.trim(),
      description: description.trim(),
      price: numericPrice,
      location: location.trim(),
      images: imageList,
      status: "Pending",
      createdAt: new Date(),
    };

    const result = await db.collection("services").insertOne(newService);
    res.status(201).json({
      success: true,
      message: "Service submitted for admin approval",
      service: { ...newService, _id: result.insertedId.toString() },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to create service" });
  }
});

// Vendor: Update own service
router.put("/:id", verifyAuth, verifyRole("vendor"), async (req, res) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid service ID" });
    }

    const db = getDB();
    const existing = await db.collection("services").findOne({ _id: new ObjectId(id) });
    if (!existing) {
      return res.status(404).json({ success: false, message: "Service not found" });
    }
    if (existing.vendorId !== req.user.id) {
      return res.status(403).json({
        success: false,
        message: "Forbidden: You can only update your own services",
      });
    }

    const { serviceName, category, description, price, location, images } = req.body;
    const updateFields = {};
    if (serviceName) updateFields.serviceName = serviceName.trim();
    if (category) updateFields.category = category.trim();
    if (description) updateFields.description = description.trim();
    if (price !== undefined && Number(price) > 0) updateFields.price = Number(price);
    if (location) updateFields.location = location.trim();
    if (Array.isArray(images)) updateFields.images = images.filter(Boolean);

    await db.collection("services").updateOne(
      { _id: new ObjectId(id) },
      { $set: updateFields }
    );

    const updated = await db.collection("services").findOne({ _id: new ObjectId(id) });
    res.json({
      success: true,
      message: "Service updated successfully",
      service: { ...updated, _id: updated._id.toString() },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to update service" });
  }
});

// Vendor: Delete own service
router.delete("/:id", verifyAuth, verifyRole("vendor"), async (req, res) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid service ID" });
    }

    const db = getDB();
    const existing = await db.collection("services").findOne({ _id: new ObjectId(id) });
    if (!existing) {
      return res.status(404).json({ success: false, message: "Service not found" });
    }
    if (existing.vendorId !== req.user.id) {
      return res.status(403).json({
        success: false,
        message: "Forbidden: You can only delete your own services",
      });
    }

    await db.collection("services").deleteOne({ _id: new ObjectId(id) });
    res.json({ success: true, message: "Service deleted successfully" });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to delete service" });
  }
});

export default router;