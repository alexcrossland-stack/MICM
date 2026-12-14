import { useUser } from "@clerk/react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { useAcceptInvitation } from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import type { PendingInvitation } from "@/lib/invitationFlow";

type Props = { invitation: PendingInvitation | null; clear: () => void };

export default function OnboardingPage({ invitation, clear }: Props) {
  const [, navigate] = useLocation();
  const { user } = useUser();
  const { toast } = useToast();
  const client = useQueryClient();
  // Never enqueue a token for automatic submission after reconnect or sign-out.
  const { mutateAsync, isPending, reset } = useAcceptInvitation({
    mutation: { gcTime: 0, retry: false, networkMode: "always" },
  });

  function leave() {
    clear();
    navigate("/", { replace: true });
  }

  async function handleAccept() {
    if (!invitation || Date.now() >= invitation.expiresAt) {
      clear();
      return;
    }
    try {
      await mutateAsync({ data: { token: invitation.token } });
      client.clear();
      leave();
      toast({ title: "Invitation accepted" });
    } catch {
      clear();
      toast({
        title: "Unable to accept invitation",
        description: "Check your verified email and reopen the link, or contact your administrator.",
        variant: "destructive",
      });
    } finally {
      reset();
    }
  }

  return (
    <main className="flex items-center justify-center min-h-screen p-4">
      <Card className="border-card-border w-full max-w-md">
        <CardHeader><CardTitle>Accept Invitation</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          {invitation ? (
            <>
              <p className="text-sm break-words">Signed in as {user?.primaryEmailAddress?.emailAddress}. The invited address must be verified on this account.</p>
              <Button onClick={handleAccept} disabled={isPending} className="w-full">
                {isPending ? "Accepting..." : "Accept & Join"}
              </Button>
            </>
          ) : (
            <p className="text-sm">Open your invitation link to join. For an expired or lost link, contact your administrator.</p>
          )}
          <Button variant="outline" onClick={leave} disabled={isPending} className="w-full">
            {invitation ? "Cancel" : "Back to dashboard"}
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
