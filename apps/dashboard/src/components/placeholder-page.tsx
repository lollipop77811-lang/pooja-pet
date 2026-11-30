import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

interface PlaceholderPageProps {
  title: string;
  description: string;
}

export function PlaceholderPage({ title, description }: PlaceholderPageProps) {
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Coming soon</CardTitle>
          <CardDescription>
            This section is ready in the navigation shell and will be built
            next.
          </CardDescription>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          You have permission to access {title.toLowerCase()}. Detailed views
          and actions will appear here once implemented.
        </CardContent>
      </Card>
    </div>
  );
}
