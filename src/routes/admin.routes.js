import express from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { verifyAuth, verifyRole } from "../middlewares/auth.middleware.js";

const router = express.Router();

// Protect all admin routes
router.use(verifyAuth, verifyRole("admin"));

// Admin Dashboard Overview stats
router.get("/overview", async (req, res) => {
  try {
    const db = getDB();
    const [
      totalUsers,
      totalVendors,
      totalCustomers,
      totalServices,
      pendingServices,
      totalTransactions,
    ] = await Promise.all([
      db.collection("user").countDocuments(),
      db.collection("user").countDocuments({ role: "vendor" }),
      db.collection("user").countDocuments({ role: "customer" }),
      db.collection("services").countDocuments(),
      db.collection("services").countDocuments({ status: "Pending" }),
      db.collection("transactions").countDocuments(),
    ]);

    res.json({
      success: true,
      stats: {
        totalUsers,
        totalVendors,
        totalCustomers,
        totalServices,
        pendingServices,
        totalTransactions,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to fetch overview stats" });
  }
});

// Get all users (search by name/email, filter by role)
router.get("/users", async (req, res) => {
  try {
    const { search, role } = req.query;
    const filter = {};

    if (role && role !== "All") {
      filter.role = role;
    }
    if (search && search.trim()) {
      const regex = { $regex: search.trim(), $options: "i" };
      filter.$or = [{ name: regex }, { email: regex }];
    }

    const db = getDB();
    const users = await db
      .collection("user")
      .find(filter)
      .project({ password: 0 })
      .sort({ createdAt: -1 })
      .toArray();

    res.json({
      success: true,
      users: users.map((u) => ({
        ...u,
        id: u.id || u._id.toString(),
        _id: u._id.toString(),
      })),
    });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to fetch users" });
  }
});

// Block or unblock a user
router.patch("/users/:id/block", async (req, res) => {
  try {
    const { id } = req.params;
    const { isBlocked } = req.body;

    if (typeof isBlocked !== "boolean") {
      return res.status(400).json({
        success: false,
        message: "isBlocked must be a boolean",
      });
    }

    if (id === req.user.id) {
      return res.status(400).json({
        success: false,
        message: "You cannot block your own admin account",
      });
    }

    const db = getDB();
    const filter = ObjectId.isValid(id)
      ? { $or: [{ id }, { _id: new ObjectId(id) }] }
      : { id };

    const result = await db
      .collection("user")
      .updateOne(filter, { $set: { isBlocked } });

    if (result.matchedCount === 0) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    res.json({
      success: true,
      message: isBlocked ? "User blocked successfully" : "User unblocked successfully",
    });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to update user status" });
  }
});

// Get all services (search & filter by status/category)
router.get("/services", async (req, res) => {
  try {
    const { search, status, category } = req.query;
    const filter = {};

    if (status && status !== "All") filter.status = status;
    if (category && category !== "All") filter.category = category;
    if (search && search.trim()) {
      filter.serviceName = { $regex: search.trim(), $options: "i" };
    }

    const db = getDB();
    const services = await db
      .collection("services")
      .find(filter)
      .sort({ createdAt: -1 })
      .toArray();

    res.json({
      success: true,
      services: services.map((s) => ({ ...s, _id: s._id.toString() })),
    });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to fetch services" });
  }
});

// Approve / Reject / Update service status
router.patch("/services/:id/status", async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!["Pending", "Approved", "Rejected"].includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Status must be Pending, Approved, or Rejected",
      });
    }
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid service ID" });
    }

    const db = getDB();
    const result = await db
      .collection("services")
      .updateOne({ _id: new ObjectId(id) }, { $set: { status } });

    if (result.matchedCount === 0) {
      return res.status(404).json({ success: false, message: "Service not found" });
    }

    res.json({
      success: true,
      message: `Service status updated to ${status}`,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to update service status" });
  }
});

// Delete inappropriate service
router.delete("/services/:id", async (req, res) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid service ID" });
    }

    const db = getDB();
    const result = await db.collection("services").deleteOne({ _id: new ObjectId(id) });
    if (result.deletedCount === 0) {
      return res.status(404).json({ success: false, message: "Service not found" });
    }

    res.json({ success: true, message: "Service deleted successfully" });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to delete service" });
  }
});

// Read-only platform transactions
router.get("/transactions", async (req, res) => {
  try {
    const db = getDB();
    const transactions = await db
      .collection("transactions")
      .find()
      .sort({ createdAt: -1 })
      .toArray();

    const vendorIds = [...new Set(transactions.map((t) => t.vendorId).filter(Boolean))];
    const vendors = await db
      .collection("user")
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
      .project({ name: 1, email: 1, businessName: 1, id: 1 })
      .toArray();

    const vendorMap = {};
    for (const v of vendors) {
      const key = v.id || v._id.toString();
      vendorMap[key] = {
        id: key,
        name: v.name,
        email: v.email,
        businessName: v.businessName || v.name,
      };
    }

    res.json({
      success: true,
      transactions: transactions.map((t) => ({
        ...t,
        _id: t._id.toString(),
        vendor: vendorMap[t.vendorId] || null,
      })),
    });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to fetch transactions" });
  }
});

export default router;