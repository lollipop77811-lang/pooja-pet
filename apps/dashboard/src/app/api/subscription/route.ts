import { GET as handleProxy } from "./[...path]/route";

export async function GET(request: Request) {
  return handleProxy(request, { params: Promise.resolve({ path: [] }) });
}
