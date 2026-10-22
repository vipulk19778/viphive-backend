import mongoose from "mongoose";

let connectionPromise: Promise<typeof mongoose> | undefined;

const connectDB = async () => {
  if (mongoose.connection.readyState === 1) return mongoose.connection;

  if (!connectionPromise) {
    connectionPromise = mongoose
      .connect(process.env.MONGO_URI as string, {
        maxPoolSize: 5,
        maxIdleTimeMS: 120000,
        serverSelectionTimeoutMS: 10000,
        connectTimeoutMS: 10000,
      })
      .catch((error: unknown) => {
        connectionPromise = undefined;
        throw error;
      });
  }

  const conn = await connectionPromise;

  if (conn.connection.readyState === 1) {
    console.log("MongoDB connected successfully");
  }

  return conn;
};

export default connectDB;
