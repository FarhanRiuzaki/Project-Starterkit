"use client";

import { useTheme } from "next-themes";
import { useEffect } from "react";
import { Toaster as Sonner, type ToasterProps } from "sonner";
import { buttonVariants } from "./button";
import { cn } from "../lib/cn";
import { Icon } from "./icon";
import { CloseIcon, ErrorIcon, InfoIcon, SpinnerIcon, SuccessIcon, WarningIcon } from "./icons";
import { toasterMounted } from "./toast";

const Toaster = (props: ToasterProps) => {
  const { resolvedTheme } = useTheme();
  // After sonner's own effect (a child's effects run first) has subscribed: toasts waiting in ./toast go out now.
  useEffect(() => { toasterMounted(true); return () => toasterMounted(false); }, []);
  return (
    <Sonner
      theme={(resolvedTheme ?? "system") as ToasterProps["theme"]}
      position="bottom-right"
      className="toaster group"
      closeButton
      duration={4000}
      visibleToasts={3}
      expand={false}
      swipeDirections={["right", "left"]}
      icons={{
        close: <Icon icon={CloseIcon} className="size-3.5" />,
        success: <Icon icon={SuccessIcon} className="size-4 text-healthy-ink" />,
        info: <Icon icon={InfoIcon} className="size-4 text-progress-ink" />,
        warning: <Icon icon={WarningIcon} className="size-4 text-degraded-ink" />,
        error: <Icon icon={ErrorIcon} className="size-4 text-down-ink" />,
        loading: <Icon icon={SpinnerIcon} className="size-4 animate-spin text-fg-2" />,
      }}
      toastOptions={{ unstyled: true, classNames: {
        toast: "group/toast grid w-full grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 rounded-lg border border-line bg-raised p-4 pr-11 text-body-sm text-fg shadow-overlay [&:not(:has([data-icon]))_[data-content]]:col-span-2 [&:not(:has([data-icon]))_[data-content]]:col-start-1 [&:not(:has([data-icon]))_[data-button]]:col-start-1",
        content: "col-start-2 row-start-1 grid min-w-0 gap-1",
        title: "text-body-sm font-medium wrap-anywhere text-fg",
        description: "text-body-sm wrap-anywhere text-fg-2",
        icon: "relative col-start-1 row-start-1 mt-0.5 grid size-4 shrink-0 place-items-center",
        closeButton: cn(buttonVariants({ variant: "ghost", size: "icon-sm" }), "absolute top-2 right-2 rounded-full"),
        actionButton: cn(buttonVariants({ variant: "secondary", size: "sm" }), "col-start-2 justify-self-start rounded-full"),
        cancelButton: cn(buttonVariants({ variant: "ghost", size: "sm" }), "col-start-2 justify-self-start rounded-full"),
      } }}
      {...props}
    />
  );
};

/** Mounted once, lazily, by the app's Providers. Show toasts with `toast` from `./toast` (loads sonner on demand). */
export { Toaster };
