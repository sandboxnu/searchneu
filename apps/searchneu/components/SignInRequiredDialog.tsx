"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "./ui/dialog";
import { Button } from "./ui/button";
import { authClient } from "@/lib/auth/auth-client";
import { useIsSmallScreen } from "./useIsSmallScreen";
import { Loader2 } from "lucide-react";
import { GoogleLogo } from "@/components/icons/Google";

/**
 * Dialog shown to users on pages that require an account. Gated on sign-in status.
 */
export function SignInRequiredDialog({
  feature,
  description,
  redirectOnDismissTo,
}: {
  feature: string;
  description: string;
  redirectOnDismissTo?: string;
}) {
  const { data: session, isPending } = authClient.useSession();
  const isSmallScreen = useIsSmallScreen();
  const pathname = usePathname();
  const router = useRouter();

  const [dismissed, setDismissed] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);

  const signedIn = isPending || session;
  const open = !signedIn && !isSmallScreen && !dismissed;

  function handleMaybeLater() {
    setDismissed(true);
    if (redirectOnDismissTo) {
      router.replace(redirectOnDismissTo);
    }
  }

  async function handleSignInClick() {
    setIsSigningIn(true);
    const onboardingUrl = `/me/link?redirect_uri=${encodeURIComponent(window.location.pathname)}`;
    await authClient.signIn.social({
      provider: "google",
      newUserCallbackURL: onboardingUrl,
      callbackURL: window.location.pathname,
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(val) => {
        if (!val) handleMaybeLater();
      }}
    >
      <DialogContent className="gap-6 rounded-lg px-6 pt-9 pb-6 sm:max-w-[636px]">
        <DialogHeader>
          <DialogTitle>Sign in to use {feature}</DialogTitle>
          <DialogDescription className="whitespace-pre-line">
            {description}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={handleMaybeLater}>
            Maybe later
          </Button>
          <Button onClick={handleSignInClick} disabled={isSigningIn}>
            {isSigningIn && <Loader2 className="animate-spin" />}
            Sign in with{" "}
            <span className="bg-neu1 rounded p-0.5">
              <GoogleLogo className="" />
            </span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
