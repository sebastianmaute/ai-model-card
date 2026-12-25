import { handleAuthRequest } from "@/lib/auth";

export const POST = (request: Request): Promise<Response> => handleAuthRequest(request);
