class ApiError extends Error {
  statusCode: number;
  status: "fail" | "error";
  errors: unknown;

  constructor(statusCode: number, message: string, errors: unknown = null) {
    super(message);

    this.statusCode = statusCode;
    this.status = statusCode >= 400 && statusCode < 500 ? "fail" : "error";
    this.errors = errors;

    Error.captureStackTrace(this, this.constructor);
  }
}

export default ApiError;
