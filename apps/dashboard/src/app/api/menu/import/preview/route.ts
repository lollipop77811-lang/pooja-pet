import { proxyMultipartUpload } from "@/lib/menu-import-proxy";

export async function POST(request: Request) {
  return proxyMultipartUpload(
    request,
    "/menu/import/preview",
    "Unable to validate import file."
  );
}
