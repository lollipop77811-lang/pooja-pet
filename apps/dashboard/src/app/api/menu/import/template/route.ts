import { proxyBinaryDownload } from "@/lib/menu-import-proxy";

export async function GET(request: Request) {
  const { search } = new URL(request.url);
  return proxyBinaryDownload(
    `/menu/import/template${search}`,
    "menu-import-template.xlsx",
    "Unable to download template."
  );
}
