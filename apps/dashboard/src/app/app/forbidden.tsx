import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function AppForbiddenPage() {
  return (
    <div className="mx-auto flex max-w-lg items-center justify-center py-12">
      <Card className="w-full">
        <CardHeader className="space-y-2">
          <div className="flex items-center gap-2 text-destructive">
            <ShieldAlert className="size-5" />
            <span className="text-xs font-semibold tracking-wide uppercase">
              Error 403
            </span>
          </div>
          <CardTitle className="text-xl">403 — Access denied</CardTitle>
          <CardDescription>
            You do not have permission to open this page. Ask an Owner or
            Manager if you need access.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Link href="/app">
            <Button type="button">Back to Dashboard</Button>
          </Link>
        </CardContent>
      </Card>
    </div>
  );
}
