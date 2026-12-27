import express from "express";
import { getDB } from "../config/db.js";
import { verifyAuth, verifyRole } from "../middlewares/auth.middleware.js";

const router = express.Router();

// Vendor dashboard overview stats
router.get("/vendor", verifyAuth, verifyRole("vendor"), async (req, res) => {
  try {
    const db = getDB();
    const [totalServices, activeServices, pendingBookings, acceptedBookings] =
      await Promise.all([
        db.collection("services").countDocuments({ vendorId: req.user.id }),
        db.collection("services").countDocuments({
          vendorId: req.user.id,
          status: "Approved",
        }),
        db.collection("bookings").countDocuments({
          vendorId: req.user.id,
          status: "Pending",
        }),
        db.collection("bookings").countDocuments({
          vendorId: req.user.id,
          status: "Accepted",
        }),
      ]);

    res.json({
      success: true,
      stats: {
        totalServices,
        activeServices,
        pendingBookings,
        acceptedBookings,
        subscriptionPlan: req.user.subscriptionPlan || "free",
        subscriptionExpiresAt: req.user.subscriptionExpiresAt || null,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to load vendor stats" });
  }
});

// Customer dashboard overview stats
router.get("/customer", verifyAuth, verifyRole("customer"), async (req, res) => {
  try {
    const db = getDB();
    const [totalBookings, pendingBookings, acceptedBookings, rejectedBookings] =
      await Promise.all([
        db.collection("bookings").countDocuments({ customerId: req.user.id }),
        db.collection("bookings").countDocuments({
          customerId: req.user.id,
          status: "Pending",
        }),
        db.collection("bookings").countDocuments({
          customerId: req.user.id,
          status: "Accepted",
        }),
        db.collection("bookings").countDocuments({
          customerId: req.user.id,
          status: "Rejected",
        }),
      ]);

    res.json({
      success: true,
      stats: {
        totalBookings,
        pendingBookings,
        acceptedBookings,
        rejectedBookings,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to load customer stats" });
  }
});

export default router;