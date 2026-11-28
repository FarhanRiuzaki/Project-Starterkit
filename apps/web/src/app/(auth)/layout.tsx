import { redirect } from "next/navigation";
import { authContext } from "@/lib/server/session";
import { SunnyGoWordmark } from "@/components/brand";
import { BRAND } from "@starterkit/shared/brand";
import { jakarta } from "./brand-font";
import { AuthBackdrop } from "@/features/auth/auth-backdrop";
import { ThemeSun } from "@/features/auth/theme-sun";

/** Public sign-in pages; someone already fully signed in goes to the dashboard. The padding grows to a phone's safe-area insets (viewport-fit=cover). */
export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  if (await authContext()) redirect("/");
  return (
    <main className="relative isolate flex min-h-svh flex-col overflow-clip bg-sheet px-6 py-8 md:p-8">
      {/* The static landscape first (CSS requests only the active theme's artwork), then the live Daybreak field over it.
          The headline and the footer note sit on a soft scrim, the form on its card. */}
      <AuthBackdrop />
      <header className={`${jakarta.variable} relative mx-auto flex w-full max-w-320 items-center gap-3 py-5 md:py-10`}><span className="relative flex"><SunnyGoWordmark className="w-30.5" />{/* The logo's sun switches day and night (wordmark viewBox: sun centre 188.3, 34 of 0 20.9 201.4 39.85). */}<ThemeSun className="absolute" style={{ left: `${(188.3 / 201.4) * 100}%`, top: `${((34 - 20.9) / 39.85) * 100}%` }} /></span><span aria-hidden="true" className="h-5 w-px bg-line" /><span className="font-brand text-title-2 font-medium text-fg-2">{BRAND.edition}</span></header>
      <div className="relative mx-auto grid w-full max-w-308 flex-1 items-center gap-10 py-6 md:grid-cols-2 md:gap-12 md:py-4 xl:gap-24">
        <div className="auth-scrim grid gap-6 max-md:hidden">
          <p className="text-display xl:text-welcome">Your team.<br />One clear view.</p>
          <p className="max-w-100 text-body text-fg-2">Manage users, access, and activity in {BRAND.name}.</p>
        </div>
        <div className="flex min-w-0 justify-center md:justify-end xl:pr-10">{children}</div>
      </div>
      <footer className="relative mx-auto w-full max-w-320 pt-8 text-caption text-fg-3"><span className="auth-scrim">{BRAND.name}</span></footer>
    </main>
  );
}
