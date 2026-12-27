import express from "express";
import Stripe from "stripe";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { verifyAuth, verifyRole } from "../middlewares/auth.middleware.js";

const router = express.Router();

const getStripe = () => {
  if (!process.env.STRIPE_SECRET_KEY) {
    throw new Error("STRIPE_SECRET_KEY is not configured in .env");
  }
  return new Stripe(process.env.STRIPE_SECRET_KEY);
};

// Vendor: Create Stripe Checkout Session for Premium Subscription
router.post(
  "/create-checkout-session",
  verifyAuth,
  verifyRole("vendor"),
  async (req, res) => {
    try {
      const stripe = getStripe();
      const clientUrl = process.env.CLIENT_URL || "http://localhost:3000";

      const session = await stripe.checkout.sessions.create({
        mode: "payment",
        payment_method_types: ["card"],
        customer_email: req.user.email,
        line_items: [
          {
            price_data: {
              currency: "usd",
              product_data: {
                name: "WedPlan Premium Vendor Plan",
                description:
                  "Unlimited active wedding services and Premium Vendor Badge for 1 month",
              },
              unit_amount: 2900, // $29.00
            },
            quantity: 1,
          },
        ],
        metadata: {
          vendorId: req.user.id,
          plan: "premium",
        },
        success_url: `${clientUrl}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${clientUrl}/payment/cancel`,
      });

      res.json({ success: true, url: session.url, sessionId: session.id });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: error.message || "Failed to create Stripe Checkout session",
      });
    }
  }
);

// Exported webhook handler (mounted with express.raw in server.js)
export const handleStripeWebhook = async (req, res) => {
  const sig = req.headers["stripe-signature"];
  let event;

  try {
    const stripe = getStripe();
    event = stripe.webhooks.constructEvent(
      req.body,
      sig,
      process.env.STRIPE_WEBHOOK_SECRET
    );
  } catch (err) {
    console.error("Stripe webhook signature verification failed:", err.message);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  if (event.type === "checkout.session.completed") {
    const session = event.data.object;
    const vendorId = session.metadata?.vendorId;
    const plan = session.metadata?.plan || "premium";

    if (vendorId && session.payment_status === "paid") {
      try {
        const db = getDB();
        const existingTx = await db.collection("transactions").findOne({
          stripeSessionId: session.id,
        });

        if (!existingTx) {
          await db.collection("transactions").insertOne({
            vendorId,
            plan,
            amount: (session.amount_total || 0) / 100,
            currency: session.currency || "usd",
            stripeSessionId: session.id,
            stripeSubscriptionId: session.subscription || null,
            status: "paid",
            createdAt: new Date(),
          });

          const expiresAt = new Date();
          expiresAt.setDate(expiresAt.getDate() + 30);

          const filter = ObjectId.isValid(vendorId)
            ? { $or: [{ id: vendorId }, { _id: new ObjectId(vendorId) }] }
            : { id: vendorId };

          await db.collection("user").updateOne(filter, {
            $set: {
              subscriptionPlan: "premium",
              subscriptionExpiresAt: expiresAt,
            },
          });
        }
      } catch (dbErr) {
        console.error("Failed to save Stripe webhook transaction:", dbErr.message);
      }
    }
  }

  res.json({ received: true });
};

// Vendor: Verify session status for UI display (does NOT activate premium)
router.get("/session-status/:sessionId", verifyAuth, verifyRole("vendor"), async (req, res) => {
  try {
    const db = getDB();
    const tx = await db.collection("transactions").findOne({
      stripeSessionId: req.params.sessionId,
      vendorId: req.user.id,
    });

    res.json({
      success: true,
      confirmed: Boolean(tx),
      transaction: tx ? { ...tx, _id: tx._id.toString() } : null,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to check payment status" });
  }
});

export default router;