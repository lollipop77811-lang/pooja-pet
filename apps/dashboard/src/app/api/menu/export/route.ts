import { proxyBinaryDownload } from "@/lib/menu-import-proxy";

export async function GET(request: Request) {
  const { search } = new URL(request.url);
  return proxyBinaryDownload(
    `/menu/export${search}`,
    "menu-export.xlsx",
    "Unable to export menu."
  );
}
