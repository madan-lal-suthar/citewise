/** Types shared between the API responses and the web client. */

export interface PublicUser {
  id: string;
  email: string;
  createdAt: string;
}

export interface ApiErrorBody {
  error: { code: string; message: string };
}
