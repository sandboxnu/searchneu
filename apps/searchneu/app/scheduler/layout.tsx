import { Header } from "@/components/navigation/Header";
import { DesktopOnlyDialog } from "@/components/DesktopOnlyDialog";
import { SignInRequiredDialog } from "@/components/SignInRequiredDialog";

export default async function Layout({ children }: LayoutProps<"/rooms">) {
  return (
    <div className="flex h-screen flex-col overflow-hidden pt-4">
      <Header />
      <DesktopOnlyDialog feature="Scheduler" />
      <SignInRequiredDialog
        feature="Scheduler"
        description={
          "You're using Scheduler in Guest Mode.\n\nThe SearchNEU Scheduler helps you build" +
          " your ideal class schedule by automatically generating valid schedule combinations " +
          "based on your course selections and preferences.\n\nSign in to unlock add-on features " +
          "like saving your plans and favoriting schedules."
        }
      />
      <div className="hidden min-h-0 flex-1 sm:block">{children}</div>
    </div>
  );
}
