declare global {
  namespace Express {
    interface Request {
      /** Set by requireAuth. Use `userIdOf(req)` in handlers rather than reading this directly. */
      user?: { id: string; email: string };
    }
  }
}
export {};
