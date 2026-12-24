import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "~/shared/i18n/translations";
import { FileImageIcon, ImageUpIcon, Trash2Icon } from "lucide-react";
import { useRef } from "react";
import type { OrganizerEvent } from "~/api/generated/types.gen";
import { Reveal } from "~/shared/motion";
import { Alert, AlertDescription } from "~/shared/ui/alert";
import { Button } from "~/shared/ui/button";
import { Spinner } from "~/shared/ui/spinner";
import { acceptedImageTypes, prepareEventImage } from "./event-image-file";
import { FormPanel, SaveBar } from "./form-fields";
import { type ImageProblem, removePoster, uploadPoster } from "./staff-events";

type PosterOutcome = { event: OrganizerEvent } | { problem: ImageProblem };

/** The Event's poster: upload, replace and remove. It is always shown whole. */
export function EventPosterPanel({
  event,
  onSaved,
}: {
  event: OrganizerEvent;
  onSaved: (event: OrganizerEvent) => void;
}) {
  const t = useTranslations();
  const { poster } = event;
  const fileInput = useRef<HTMLInputElement>(null);

  const change = useMutation({
    /** The chosen file, or null to remove the poster. */
    mutationFn: async (chosen: File | null): Promise<PosterOutcome> => {
      if (!chosen) return removePoster(event.id);
      const prepared = await prepareEventImage(chosen);
      return prepared ? uploadPoster(event.id, prepared) : { problem: "IMAGE_UNSUPPORTED" };
    },
    onSuccess: (outcome) => {
      if ("event" in outcome) onSaved(outcome.event);
    },
  });
  const uploading = change.isPending && change.variables !== null;
  const answered = change.data && "problem" in change.data ? change.data.problem : null;
  const problem = change.isError ? "failed" : answered;
  const saved = change.isSuccess && !answered;

  return (
    <FormPanel title={t("Poster.title")} description={t("Poster.description")}>
      {poster ? (
        <img
          src={poster.url}
          alt={t("Poster.current")}
          width={poster.width}
          height={poster.height}
          className="h-auto w-full max-w-64 rounded-xl border"
        />
      ) : (
        <div className="flex aspect-[1/1.414] w-full max-w-40 items-center justify-center rounded-xl border border-dashed text-muted-foreground">
          <FileImageIcon aria-hidden="true" className="size-8" />
          <span className="sr-only">{t("Poster.none")}</span>
        </div>
      )}
      <input
        ref={fileInput}
        type="file"
        accept={acceptedImageTypes}
        className="sr-only"
        tabIndex={-1}
        aria-label={poster ? t("Poster.chooseNew") : t("Poster.choose")}
        onChange={(input) => {
          const chosen = input.target.files?.[0];
          input.target.value = "";
          if (chosen) change.mutate(chosen);
        }}
      />
      <Reveal show={problem !== null}>
        {problem && (
          <Alert variant="destructive">
            <AlertDescription>{t(`EventProblems.${problem}`)}</AlertDescription>
          </Alert>
        )}
      </Reveal>
      <SaveBar
        sticky={false}
        saved={saved}
        savedLabel={change.variables ? t("Poster.uploaded") : t("Poster.removed")}
      >
        <Button
          type="button"
          variant="outline"
          disabled={change.isPending}
          onClick={() => fileInput.current?.click()}
        >
          {uploading ? (
            <Spinner role="presentation" aria-hidden="true" aria-label={undefined} />
          ) : (
            <ImageUpIcon aria-hidden="true" />
          )}
          {poster ? t("Poster.replace") : t("Poster.upload")}
        </Button>
        {poster && (
          <Button
            type="button"
            variant="ghost"
            disabled={change.isPending}
            onClick={() => change.mutate(null)}
          >
            <Trash2Icon aria-hidden="true" />
            {t("Poster.remove")}
          </Button>
        )}
      </SaveBar>
    </FormPanel>
  );
}
