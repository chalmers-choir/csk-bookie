import { useMutation } from "@tanstack/react-query";
import { ImageIcon, ImageUpIcon, Trash2Icon } from "lucide-react";
import { useId, useRef, useState } from "react";
import type { FocalPoint, OrganizerEvent } from "~/api/generated/types.gen";
import { Reveal } from "~/shared/motion";
import { Alert, AlertDescription } from "~/shared/ui/alert";
import { Button } from "~/shared/ui/button";
import { Spinner } from "~/shared/ui/spinner";
import { acceptedImageTypes, prepareEventImage } from "./event-image-file";
import { FormPanel, SaveBar, TextField } from "./form-fields";
import {
  describeImage,
  type ImageProblem,
  problemMessages,
  removeImage,
  uploadImage,
} from "./staff-events";

type EventImage = NonNullable<OrganizerEvent["image"]>;
type ImageOutcome = { event: OrganizerEvent } | { problem: ImageProblem };

const focalStep = 5;

function clampPercent(value: number) {
  return Math.round(Math.min(100, Math.max(0, value)) * 10) / 10;
}

/**
 * Picks the point to keep in view when the image is cropped. Click the image or use the arrow
 * keys. The two crops below show how cards and the concert page will frame it.
 */
function FocalPointPicker({
  image,
  focalPoint,
  onChange,
}: {
  image: EventImage;
  focalPoint: FocalPoint;
  onChange: (point: FocalPoint) => void;
}) {
  const objectPosition = `${focalPoint.x}% ${focalPoint.y}%`;
  return (
    <div className="grid gap-3">
      <button
        type="button"
        className="relative w-full cursor-crosshair overflow-hidden rounded-xl border outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
        aria-label={`Focal point, ${Math.round(focalPoint.x)}% from the left and ${Math.round(focalPoint.y)}% from the top. Click the image or use the arrow keys to move it.`}
        onClick={(click) => {
          const box = click.currentTarget.getBoundingClientRect();
          onChange({
            x: clampPercent(((click.clientX - box.left) / box.width) * 100),
            y: clampPercent(((click.clientY - box.top) / box.height) * 100),
          });
        }}
        onKeyDown={(key) => {
          const move = {
            ArrowLeft: [-focalStep, 0],
            ArrowRight: [focalStep, 0],
            ArrowUp: [0, -focalStep],
            ArrowDown: [0, focalStep],
          }[key.key];
          if (!move) return;
          key.preventDefault();
          onChange({
            x: clampPercent(focalPoint.x + move[0]!),
            y: clampPercent(focalPoint.y + move[1]!),
          });
        }}
      >
        <img
          src={image.url}
          alt=""
          width={image.width}
          height={image.height}
          className="block h-auto w-full"
        />
        <span
          aria-hidden="true"
          className="absolute size-6 -translate-1/2 rounded-full border-2 border-white shadow-[0_0_0_2px_rgb(0_0_0/0.45)]"
          style={{ left: `${focalPoint.x}%`, top: `${focalPoint.y}%` }}
        />
      </button>
      <div className="grid grid-cols-[2fr_1fr] gap-3" aria-hidden="true">
        <img
          src={image.url}
          alt=""
          className="aspect-video w-full rounded-lg border object-cover"
          style={{ objectPosition }}
        />
        <img
          src={image.url}
          alt=""
          className="aspect-square w-full rounded-lg border object-cover"
          style={{ objectPosition }}
        />
      </div>
    </div>
  );
}

/** The Event's one image: upload, alt text, credit, focal point, replace and remove. */
export function EventImagePanel({
  event,
  onSaved,
}: {
  event: OrganizerEvent;
  onSaved: (event: OrganizerEvent) => void;
}) {
  const id = useId();
  const image = event.image;
  const fileInput = useRef<HTMLInputElement>(null);
  const [alt, setAlt] = useState(image?.alt ?? "");
  const [credit, setCredit] = useState(image?.credit ?? "");
  const [focalPoint, setFocalPoint] = useState<FocalPoint>(image?.focalPoint ?? { x: 50, y: 50 });
  const [problem, setProblem] = useState<ImageProblem | "failed" | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  function settle(outcome: ImageOutcome, message: string) {
    if ("problem" in outcome) {
      setProblem(outcome.problem);
      setSaved(null);
      return;
    }
    setProblem(null);
    setSaved(message);
    const next = outcome.event.image;
    setAlt(next?.alt ?? alt);
    setCredit(next?.credit ?? "");
    setFocalPoint(next?.focalPoint ?? { x: 50, y: 50 });
    onSaved(outcome.event);
  }

  const failed = () => {
    setProblem("failed");
    setSaved(null);
  };

  const upload = useMutation({
    mutationFn: async (chosen: File): Promise<ImageOutcome> => {
      const prepared = await prepareEventImage(chosen);
      if (!prepared) return { problem: "IMAGE_UNSUPPORTED" };
      return uploadImage(event.id, prepared, {
        ...(alt.trim() && { alt }),
        ...(credit.trim() && { credit }),
      });
    },
    onSuccess: (outcome) => settle(outcome, "Image uploaded."),
    onError: failed,
  });
  const describe = useMutation({
    mutationFn: () => describeImage(event.id, { alt, credit: credit.trim() || null, focalPoint }),
    onSuccess: (outcome) => settle(outcome, "Image details saved."),
    onError: failed,
  });
  const remove = useMutation({
    mutationFn: () => removeImage(event.id),
    onSuccess: (outcome) => settle(outcome, "Image removed."),
    onError: failed,
  });
  const busy = upload.isPending || describe.isPending || remove.isPending;

  return (
    <FormPanel
      title="Event image"
      description="Shown on the Choir website and the guest page. Choose a JPEG, PNG or WebP photo. It is resized before upload."
    >
      {image ? (
        <FocalPointPicker image={image} focalPoint={focalPoint} onChange={setFocalPoint} />
      ) : (
        <div className="flex aspect-video items-center justify-center rounded-xl border border-dashed text-muted-foreground">
          <ImageIcon aria-hidden="true" className="size-8" />
          <span className="sr-only">No image yet</span>
        </div>
      )}
      <input
        ref={fileInput}
        id={`${id}-file`}
        type="file"
        accept={acceptedImageTypes}
        className="sr-only"
        tabIndex={-1}
        aria-label={image ? "Replace image" : "Upload image"}
        onChange={(change) => {
          const chosen = change.target.files?.[0];
          change.target.value = "";
          if (chosen) upload.mutate(chosen);
        }}
      />
      <TextField
        id={`${id}-alt`}
        name="alt"
        label="Alt text"
        hint="Describe the photo for guests who can’t see it. Required before publishing."
        value={alt}
        onChange={setAlt}
        onBlur={() => {}}
      />
      <TextField
        id={`${id}-credit`}
        name="credit"
        label="Photo credit (optional)"
        value={credit}
        onChange={setCredit}
        onBlur={() => {}}
      />
      <Reveal show={problem !== null}>
        {problem && (
          <Alert variant="destructive">
            <AlertDescription>{problemMessages[problem]}</AlertDescription>
          </Alert>
        )}
      </Reveal>
      <SaveBar sticky={false} saved={saved !== null} savedLabel={saved ?? undefined}>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => fileInput.current?.click()}
        >
          {upload.isPending ? (
            <Spinner role="presentation" aria-hidden="true" aria-label={undefined} />
          ) : (
            <ImageUpIcon aria-hidden="true" />
          )}
          {image ? "Replace image" : "Upload image"}
        </Button>
        {image && (
          <>
            <Button type="button" disabled={busy} onClick={() => describe.mutate()}>
              {describe.isPending && (
                <Spinner role="presentation" aria-hidden="true" aria-label={undefined} />
              )}
              Save image details
            </Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => remove.mutate()}>
              <Trash2Icon aria-hidden="true" />
              Remove image
            </Button>
          </>
        )}
      </SaveBar>
    </FormPanel>
  );
}
