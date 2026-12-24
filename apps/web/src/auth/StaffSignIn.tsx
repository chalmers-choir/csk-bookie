import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "~/shared/i18n/translations";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState } from "react";
import { client } from "~/api/client";
import {
  getHubSignInAvailability,
  getStaffSession,
  listDoorPerformances,
  signInLocalStaff,
  signInVolunteer,
} from "~/api/generated/sdk.gen";
import { Alert, AlertDescription, AlertTitle } from "~/shared/ui/alert";
import { Button } from "~/shared/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "~/shared/ui/field";
import { Input } from "~/shared/ui/input";
import { Reveal } from "~/shared/motion";
import { LoadingRows } from "~/shared/page";
import { Separator } from "~/shared/ui/separator";
import { Spinner } from "~/shared/ui/spinner";
import { KeyRoundIcon } from "lucide-react";
import { motion } from "motion/react";
import { replaceStaffSession, type StaffSession } from "./staff-session";

const hubSignInPath = "/api/staff/hub/sign-in";

type SignInProblem =
  | "hub_denied"
  | "hub_failed"
  | "code_invalid"
  | "rate_limited"
  | "fixtures_missing"
  | "dev_sign_in_off"
  | "failed";

type SignInRequest =
  | { kind: "code"; code: string }
  | { kind: "fixture"; role: StaffSession["role"] };
type SignInResult = { session: StaffSession } | { problem: SignInProblem };

async function sendSignIn(request: SignInRequest): Promise<SignInResult> {
  if (request.kind === "fixture") {
    const result = await signInLocalStaff({
      client,
      body: { role: request.role, transport: "cookie" },
    });
    if (result.data) return readNewSession();
    const status = result.response?.status;
    if (status === 503) return { problem: "fixtures_missing" };
    return { problem: status === 404 ? "dev_sign_in_off" : "failed" };
  }

  const result = await signInVolunteer({
    client,
    body: { code: request.code, transport: "cookie" },
  });
  if (result.data) return readNewSession();
  if (result.error?.code === "SIGN_IN_CODE_INVALID") return { problem: "code_invalid" };
  if (result.error?.code === "SIGN_IN_RATE_LIMITED") return { problem: "rate_limited" };
  return { problem: "failed" };
}

/** Reads the session the sign-in just set, so the cache holds the signed-in Staff Actor. */
async function readNewSession(): Promise<SignInResult> {
  const result = await getStaffSession({ client });
  return result.data ? { session: result.data } : { problem: "failed" };
}

export function StaffSignIn({
  sessionEnded,
  hubStatus,
}: {
  sessionEnded: boolean;
  hubStatus?: "denied" | "failed" | "manual";
}) {
  const t = useTranslations();
  const id = useId();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [code, setCode] = useState("");
  const [missingCode, setMissingCode] = useState(false);
  const [problem, setProblem] = useState<SignInProblem | null>(
    hubStatus === "denied" ? "hub_denied" : hubStatus === "failed" ? "hub_failed" : null,
  );
  const hubAvailability = useQuery({
    queryKey: ["hub-sign-in-availability"],
    queryFn: async ({ signal }) =>
      (await getHubSignInAvailability({ client, signal })).data?.enabled ?? false,
  });

  const autoSignIn = hubAvailability.data && !sessionEnded && !hubStatus;
  const redirecting = useRef(false);

  useEffect(() => {
    if (!autoSignIn || redirecting.current) return;
    redirecting.current = true;
    window.location.replace(hubSignInPath + "?prompt=none");
  }, [autoSignIn]);

  const signIn = useMutation({
    mutationFn: sendSignIn,
    retry: false,
    onMutate: () => setProblem(null),
    onSuccess: async (result, request) => {
      if ("problem" in result) {
        setProblem(result.problem);
        return;
      }
      const events =
        request.kind === "code" && result.session.role === "door"
          ? await listDoorPerformances({ client })
              .then(({ data }) => data ?? [])
              .catch(() => [])
          : [];
      replaceStaffSession(queryClient, result.session);
      const [only] = events;
      if (events.length === 1 && only) {
        void navigate({
          to: "/staff/performances/$performanceId/bookings",
          params: { performanceId: only.id },
          replace: true,
        });
        return;
      }
      void navigate({ to: "/staff", search: {}, replace: true });
    },
    onError: () => setProblem("failed"),
  });

  if (hubAvailability.isPending && !sessionEnded && !hubStatus) {
    return <LoadingRows label={t("SignIn.checkingMethods")} rows={2} />;
  }
  if (autoSignIn) return <LoadingRows label={t("SignIn.checkingHub")} rows={2} />;

  const notice = problem ?? (sessionEnded ? "session_ended" : null);

  return (
    <section className="mx-auto grid w-full max-w-sm gap-6 pt-10 sm:pt-20">
      <motion.div
        className="grid gap-2"
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
      >
        <span
          aria-hidden="true"
          className="mb-2 grid size-10 place-items-center rounded-xl bg-accent text-accent-foreground"
        >
          <KeyRoundIcon className="size-5" />
        </span>
        <h1 className="display-title text-4xl">{t("SignIn.title")}</h1>
      </motion.div>

      <Reveal show={notice !== null}>
        {notice && (
          <Alert variant="destructive">
            <AlertTitle>{t(`SignIn.problems.${notice}.title`)}</AlertTitle>
            <AlertDescription>{t(`SignIn.problems.${notice}.description`)}</AlertDescription>
          </Alert>
        )}
      </Reveal>

      {hubAvailability.data && (
        <form action={hubSignInPath} method="get">
          <Button type="submit" size="lg" className="h-11 w-full" disabled={signIn.isPending}>
            {t("SignIn.withHub")}
          </Button>
        </form>
      )}

      <form
        className="grid gap-4 rounded-2xl border bg-card p-5 shadow-sm"
        noValidate
        aria-busy={signIn.isPending}
        onSubmit={(event) => {
          event.preventDefault();
          const trimmed = code.trim();
          setMissingCode(!trimmed);
          if (trimmed) signIn.mutate({ kind: "code", code: trimmed });
        }}
      >
        <Field data-invalid={missingCode}>
          <FieldLabel htmlFor={`${id}-code`}>{t("SignIn.code")}</FieldLabel>
          <Input
            id={`${id}-code`}
            name="code"
            className="h-11 text-center text-lg font-semibold tracking-[0.2em] uppercase md:text-lg"
            value={code}
            onChange={(event) => setCode(event.target.value)}
            autoComplete="one-time-code"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={64}
            aria-invalid={missingCode}
            aria-describedby={`${id}-code-hint${missingCode ? ` ${id}-code-error` : ""}`}
          />
          <FieldDescription id={`${id}-code-hint`}>{t("SignIn.codeHint")}</FieldDescription>
          {missingCode && (
            <FieldError id={`${id}-code-error`}>{t("SignIn.codeRequired")}</FieldError>
          )}
        </Field>
        <Button type="submit" size="lg" className="h-10" disabled={signIn.isPending}>
          {signIn.isPending && (
            <Spinner role="presentation" aria-hidden="true" aria-label={undefined} />
          )}
          {t("SignIn.signIn")}
        </Button>
      </form>

      {import.meta.env.DEV && (
        <section className="grid gap-3" aria-labelledby={`${id}-dev`}>
          <Separator />
          <div>
            <h2 id={`${id}-dev`} className="text-sm font-medium">
              {t("SignIn.devTitle")}
            </h2>
            <p className="text-sm text-muted-foreground">{t("SignIn.devHint")}</p>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <Button
              variant="outline"
              disabled={signIn.isPending}
              onClick={() => signIn.mutate({ kind: "fixture", role: "organizer" })}
            >
              {t("SignIn.devOrganizer")}
            </Button>
            <Button
              variant="outline"
              disabled={signIn.isPending}
              onClick={() => signIn.mutate({ kind: "fixture", role: "door" })}
            >
              {t("SignIn.devDoor")}
            </Button>
            <Button
              variant="outline"
              className="sm:col-span-2"
              disabled={signIn.isPending}
              onClick={() => setProblem("hub_denied")}
            >
              {t("SignIn.devMember")}
            </Button>
          </div>
        </section>
      )}
    </section>
  );
}
