import { AdminLoginForm } from "@/components/admin-login-form";

interface AdminLoginPageProps {
  searchParams: Promise<{ expired?: string | string[] }>;
}

export default async function AdminLoginPage({
  searchParams,
}: AdminLoginPageProps) {
  const params = await searchParams;
  const expired =
    params.expired === "1" ||
    (Array.isArray(params.expired) && params.expired.includes("1"));

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-neutral-50 px-4 py-8">
      <AdminLoginForm sessionExpired={expired} />
    </main>
  );
}
