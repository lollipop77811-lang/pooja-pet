import { proxyBinaryDownload } from "@/lib/menu-import-proxy";

export async function GET(
  request: Request,
  context: { params: Promise<{ name: string }> },
) {
  const { name } = await context.params;
  const { searchParams } = new URL(request.url);
  const format = searchParams.get("format") ?? "xlsx";
  const ext = format === "pdf" ? "pdf" : format === "csv" ? "csv" : "xlsx";
  return proxyBinaryDownload(
    `/reports/${encodeURIComponent(name)}/export?${searchParams.toString()}`,
    `${name}-report.${ext}`,
    "Unable to export report.",
  );
}
