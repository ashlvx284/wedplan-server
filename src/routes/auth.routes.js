import express from "express";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import { fromNodeHeaders } from "better-auth/node";
import { getAuth } from "../config/auth.js";
import { getDB } from "../config/db.js";
import { verifyAuth } from "../middlewares/auth.middleware.js";

const router = express.Router();

// Generate JWT token from active Better Auth session
router.post("/jwt", async (req, res) => {
  try {
    const auth = await getAuth();
    const session = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    });

    if (!session?.user?.id) {
      return res.status(401).json({
        success: false,
        message: "No active session found",
      });
    }

    const db = getDB();
    const usersCollection = db.collection("user");
    let user = await usersCollection.findOne({ id: session.user.id });
    if (!user && ObjectId.isValid(session.user.id)) {
      user = await usersCollection.findOne({
        _id: new ObjectId(session.user.id),
      });
    }

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    if (user.isBlocked) {
      return res.status(403).json({
        success: false,
        message: "Your account has been blocked by admin",
      });
    }

    const userId = user.id || user._id.toString();
    const token = jwt.sign(
      { userId, email: user.email, role: user.role || "customer" },
      process.env.JWT_SECRET,
      { expiresIn: "7d" }
    );

    res.json({
      success: true,
      token,
      user: {
        id: userId,
        name: user.name,
        email: user.email,
        image: user.image || "",
        role: user.role || "customer",
        businessName: user.businessName || "",
        subscriptionPlan: user.subscriptionPlan || "free",
        subscriptionExpiresAt: user.subscriptionExpiresAt || null,
        isBlocked: Boolean(user.isBlocked),
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to generate token",
    });
  }
});

// Get currently logged-in user profile
router.get("/me", verifyAuth, (req, res) => {
  res.json({
    success: true,
    user: req.user,
  });
});

// Update profile (cannot modify role, isBlocked, or subscriptionPlan)
router.put("/profile", verifyAuth, async (req, res) => {
  try {
    const { name, image, businessName } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({
        success: false,
        message: "Name is required",
      });
    }

    const updateFields = {
      name: name.trim(),
    };
    if (typeof image === "string") {
      updateFields.image = image.trim();
    }
    if (req.user.role === "vendor" && typeof businessName === "string") {
      updateFields.businessName = businessName.trim();
    }

    const db = getDB();
    const usersCollection = db.collection("user");
    const filter = ObjectId.isValid(req.user.id)
      ? { $or: [{ id: req.user.id }, { _id: new ObjectId(req.user.id) }] }
      : { id: req.user.id };

    await usersCollection.updateOne(filter, { $set: updateFields });

    const updatedUser = await usersCollection.findOne(filter);
    res.json({
      success: true,
      message: "Profile updated successfully",
      user: {
        id: updatedUser.id || updatedUser._id.toString(),
        name: updatedUser.name,
        email: updatedUser.email,
        image: updatedUser.image || "",
        role: updatedUser.role || "customer",
        businessName: updatedUser.businessName || "",
        subscriptionPlan: updatedUser.subscriptionPlan || "free",
        subscriptionExpiresAt: updatedUser.subscriptionExpiresAt || null,
        isBlocked: Boolean(updatedUser.isBlocked),
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to update profile",
    });
  }
});

export default router;