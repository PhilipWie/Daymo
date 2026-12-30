import { LanguageSwitch } from "@/components/language-switch";
import { appName } from "@/lib/app";

export default function HomePage() {
  return (
    <main className="p-4">
      <h1 className="text-2xl font-semibold">{appName}</h1>
      <LanguageSwitch />
    </main>
  );
}
