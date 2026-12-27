import dns from "node:dns";
dns.setServers(["1.1.1.1", "8.8.8.8"]);
import { MongoClient, ServerApiVersion } from "mongodb";
import dotenv from "dotenv";

dotenv.config();

const uri = process.env.MONGODB_URI;
const dbName = process.env.DB_NAME || "wedplan";

if (!uri) {
  throw new Error("MONGODB_URI is missing in .env file");
}

const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  },
});

let dbInstance = null;

export const connectDB = async () => {
  if (dbInstance) return dbInstance;
  await client.connect();
  dbInstance = client.db(dbName);
  console.log(`✅ MongoDB connected to database: ${dbName}`);
  return dbInstance;
};

export const getDB = () => {
  if (!dbInstance) {
    throw new Error("Database not initialized. Call connectDB() first.");
  }
  return dbInstance;
};

export { client };