import { SignupForm } from "@/components/auth/signup-form";

export default function SignupPage() {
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
      <SignupForm />
    </main>
  );
}
