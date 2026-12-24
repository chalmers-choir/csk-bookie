import { useMutation } from "@tanstack/react-query";
import { FileImageIcon, ImageUpIcon, Trash2Icon } from "lucide-react";
import { useRef } from "react";
import type { OrganizerEvent } from "~/api/generated/types.gen";
import { Reveal } from "~/shared/motion";
import { Alert, AlertDescription } from "~/shared/ui/alert";
import { Button } from "~/shared/ui/button";
import { Spinner } from "~/shared/ui/spinner";
import { acceptedImageTypes, prepareEventImage } from "./event-image-file";
import { FormPanel, SaveBar } from "./form-fields";
import { type ImageProblem, problemMessages, removePoster, uploadPoster } from "./staff-events";

type PosterOutcome = { event: OrganizerEvent } | { problem: ImageProblem };

/** The Event's poster: upload, replace and remove. It is always shown whole. */
export function EventPosterPanel({
  event,
  onSaved,
}: {
  event: OrganizerEvent;
  onSaved: (event: OrganizerEvent) => void;
}) {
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
    <FormPanel
      title="Poster"
      description="Shown whole on the guest page and the Choir website, beside the Event image. Choose a JPEG, PNG or WebP file, not a PDF. Repeat its details in the Event’s text, for guests who can’t read the poster."
    >
      {poster ? (
        <img
          src={poster.url}
          alt="Current poster"
          width={poster.width}
          height={poster.height}
          className="h-auto w-full max-w-64 rounded-xl border"
        />
      ) : (
        <div className="flex aspect-[1/1.414] w-full max-w-40 items-center justify-center rounded-xl border border-dashed text-muted-foreground">
          <FileImageIcon aria-hidden="true" className="size-8" />
          <span className="sr-only">No poster yet</span>
        </div>
      )}
      <input
        ref={fileInput}
        type="file"
        accept={acceptedImageTypes}
        className="sr-only"
        tabIndex={-1}
        aria-label={poster ? "Choose a new poster" : "Choose a poster"}
        onChange={(input) => {
          const chosen = input.target.files?.[0];
          input.target.value = "";
          if (chosen) change.mutate(chosen);
        }}
      />
      <Reveal show={problem !== null}>
        {problem && (
          <Alert variant="destructive">
            <AlertDescription>{problemMessages[problem]}</AlertDescription>
          </Alert>
        )}
      </Reveal>
      <SaveBar
        sticky={false}
        saved={saved}
        savedLabel={change.variables ? "Poster uploaded." : "Poster removed."}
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
          {poster ? "Replace poster" : "Upload poster"}
        </Button>
        {poster && (
          <Button
            type="button"
            variant="ghost"
            disabled={change.isPending}
            onClick={() => change.mutate(null)}
          >
            <Trash2Icon aria-hidden="true" />
            Remove poster
          </Button>
        )}
      </SaveBar>
    </FormPanel>
  );
}
