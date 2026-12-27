import express from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { verifyAuth, verifyRole } from "../middlewares/auth.middleware.js";

const router = express.Router();

// Helper to enrich bookings with service, vendor, and customer info
const enrichBookings = async (bookings) => {
  const db = getDB();
  const serviceIds = [...new Set(bookings.map((b) => b.serviceId).filter(ObjectId.isValid))];
  const userIds = [
    ...new Set([
      ...bookings.map((b) => b.vendorId),
      ...bookings.map((b) => b.customerId),
    ].filter(Boolean)),
  ];

  const [services, users] = await Promise.all([
    db
      .collection("services")
      .find({ _id: { $in: serviceIds.map((id) => new ObjectId(id)) } })
      .toArray(),
    db
      .collection("user")
      .find({
        $or: [
          { id: { $in: userIds } },
          {
            _id: {
              $in: userIds
                .filter((id) => ObjectId.isValid(id))
                .map((id) => new ObjectId(id)),
            },
          },
        ],
      })
      .project({ name: 1, email: 1, image: 1, businessName: 1, id: 1 })
      .toArray(),
  ]);

  const serviceMap = {};
  for (const s of services) {
    serviceMap[s._id.toString()] = {
      _id: s._id.toString(),
      serviceName: s.serviceName,
      category: s.category,
      price: s.price,
      location: s.location,
      images: s.images || [],
    };
  }

  const userMap = {};
  for (const u of users) {
    const key = u.id || u._id.toString();
    userMap[key] = {
      id: key,
      name: u.name,
      email: u.email,
      image: u.image || "",
      businessName: u.businessName || u.name,
    };
  }

  return bookings.map((b) => ({
    ...b,
    _id: b._id.toString(),
    service: serviceMap[b.serviceId] || null,
    vendor: userMap[b.vendorId] || null,
    customer: userMap[b.customerId] || null,
  }));
};

// Customer: Submit booking request
router.post("/", verifyAuth, verifyRole("customer"), async (req, res) => {
  try {
    const { serviceId, eventDate, eventLocation, message } = req.body;

    if (!serviceId || !eventDate || !eventLocation) {
      return res.status(400).json({
        success: false,
        message: "Service, event date, and event location are required",
      });
    }

    if (!ObjectId.isValid(serviceId)) {
      return res.status(400).json({ success: false, message: "Invalid service ID" });
    }

    const db = getDB();
    const service = await db.collection("services").findOne({ _id: new ObjectId(serviceId) });
    if (!service) {
      return res.status(404).json({ success: false, message: "Service not found" });
    }
    if (service.status !== "Approved") {
      return res.status(400).json({
        success: false,
        message: "Only approved services can be booked",
      });
    }
    if (service.vendorId === req.user.id) {
      return res.status(403).json({
        success: false,
        message: "You cannot book your own service",
      });
    }

    // Prevent duplicate active booking for same service and event date
    const duplicate = await db.collection("bookings").findOne({
      serviceId,
      eventDate: eventDate.trim(),
      status: { $in: ["Pending", "Accepted"] },
    });
    if (duplicate) {
      return res.status(409).json({
        success: false,
        message: "This service already has an active booking request for the selected date",
      });
    }

    const newBooking = {
      serviceId,
      vendorId: service.vendorId,
      customerId: req.user.id,
      eventDate: eventDate.trim(),
      eventLocation: eventLocation.trim(),
      message: (message || "").trim(),
      status: "Pending",
      createdAt: new Date(),
    };

    const result = await db.collection("bookings").insertOne(newBooking);
    res.status(201).json({
      success: true,
      message: "Booking request submitted successfully",
      booking: { ...newBooking, _id: result.insertedId.toString() },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to submit booking request" });
  }
});

// Customer: Get my bookings
router.get("/customer", verifyAuth, verifyRole("customer"), async (req, res) => {
  try {
    const db = getDB();
    const bookings = await db
      .collection("bookings")
      .find({ customerId: req.user.id })
      .sort({ createdAt: -1 })
      .toArray();

    const enriched = await enrichBookings(bookings);
    res.json({ success: true, bookings: enriched });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to fetch bookings" });
  }
});

// Customer: Cancel pending booking
router.patch("/:id/cancel", verifyAuth, verifyRole("customer"), async (req, res) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid booking ID" });
    }

    const db = getDB();
    const booking = await db.collection("bookings").findOne({ _id: new ObjectId(id) });
    if (!booking) {
      return res.status(404).json({ success: false, message: "Booking not found" });
    }
    if (booking.customerId !== req.user.id) {
      return res.status(403).json({
        success: false,
        message: "Forbidden: You can only cancel your own bookings",
      });
    }
    if (booking.status !== "Pending") {
      return res.status(400).json({
        success: false,
        message: "Only pending booking requests can be cancelled",
      });
    }

    await db.collection("bookings").updateOne(
      { _id: new ObjectId(id) },
      { $set: { status: "Cancelled" } }
    );

    res.json({ success: true, message: "Booking request cancelled" });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to cancel booking" });
  }
});

// Vendor: Get booking requests for vendor's services
router.get("/vendor", verifyAuth, verifyRole("vendor"), async (req, res) => {
  try {
    const db = getDB();
    const bookings = await db
      .collection("bookings")
      .find({ vendorId: req.user.id })
      .sort({ createdAt: -1 })
      .toArray();

    const enriched = await enrichBookings(bookings);
    res.json({ success: true, bookings: enriched });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to fetch booking requests" });
  }
});

// Vendor: Accept or Reject pending booking
router.patch("/:id/status", verifyAuth, verifyRole("vendor"), async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!["Accepted", "Rejected"].includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Status must be Accepted or Rejected",
      });
    }
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid booking ID" });
    }

    const db = getDB();
    const booking = await db.collection("bookings").findOne({ _id: new ObjectId(id) });
    if (!booking) {
      return res.status(404).json({ success: false, message: "Booking not found" });
    }
    if (booking.vendorId !== req.user.id) {
      return res.status(403).json({
        success: false,
        message: "Forbidden: You can only manage bookings for your own services",
      });
    }
    if (booking.status !== "Pending") {
      return res.status(400).json({
        success: false,
        message: "Only pending booking requests can be processed",
      });
    }

    await db.collection("bookings").updateOne(
      { _id: new ObjectId(id) },
      { $set: { status } }
    );

    res.json({ success: true, message: `Booking ${status.toLowerCase()} successfully` });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to update booking status" });
  }
});

export default router;