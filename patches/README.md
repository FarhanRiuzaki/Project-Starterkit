# Dependency patches

`sonner@2.0.8.patch` gives keyboard focus the same stack expansion and timer pause as pointer hover. It keeps a focused single toast paused, prevents mouse leave from collapsing a keyboard-focused stack, and resumes after focus leaves (unless still hovered). Both CommonJS and ESM distributions are patched.

Bun applies it through `patchedDependencies`; both Docker dependency stages copy this directory before their frozen install. No published version changes. Recheck upstream behavior on an upgrade and remove the patch if the fix is included.

Regression coverage: `apps/web/tests/e2e/global-feedback.spec.ts` focuses a toast control for longer than the default lifetime and checks that the whole stack remains available in three viewports, with normal/reduced motion and light/dark themes.
