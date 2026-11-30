import { LoginForm } from "@/components/auth/login-form";

interface LoginPageProps {
  searchParams: Promise<{ expired?: string | string[] }>;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const expired =
    params.expired === "1" ||
    (Array.isArray(params.expired) && params.expired.includes("1"));

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-muted/30 px-4 py-8">
      <div className="mb-6 text-center">
        <p className="text-sm font-semibold tracking-tight text-foreground">
          Pooja POS
        </p>
        <p className="text-xs text-muted-foreground">
          Restaurant operations made simple
        </p>
      </div>
      <LoginForm sessionExpired={expired} />
    </main>
  );
}
