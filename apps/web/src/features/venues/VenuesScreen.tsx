import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "~/shared/i18n/translations";
import { MapPinIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useId, useState } from "react";
import type { Venue } from "~/api/generated/types.gen";
import { SaveBar, TextField } from "~/features/events/form-fields";
import { LoadingRows, PageHeader } from "~/shared/page";
import { Alert, AlertDescription } from "~/shared/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "~/shared/ui/alert-dialog";
import { Button } from "~/shared/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "~/shared/ui/empty";
import { removeVenue, saveVenue, venuesQuery } from "./venues";

/** The Organizers' shared list of Venues, used to fill in where an Event takes place. */
export function VenuesScreen() {
  const t = useTranslations();
  const venues = useQuery(venuesQuery);
  const queryClient = useQueryClient();
  /** The Venue being edited, `"new"` while adding one. */
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Venue | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: venuesQuery.queryKey });
  const remove = useMutation({
    mutationFn: (venue: Venue) => removeVenue(venue.id),
    onSuccess: async () => {
      await refresh();
      setDeleting(null);
    },
  });

  function closeForm() {
    setEditing(null);
    void refresh();
  }

  return (
    <section className="max-w-3xl">
      <PageHeader
        back={{ label: t("Common.allEvents"), to: "/staff", search: {} }}
        title={t("Venues.title")}
        meta={t("Venues.intro")}
        actions={
          editing !== "new" && (
            <Button onClick={() => setEditing("new")}>
              <PlusIcon aria-hidden="true" />
              {t("Venues.new")}
            </Button>
          )
        }
      />
      {editing === "new" && (
        <div className="mb-3 rounded-2xl border bg-card p-4 sm:p-6">
          <VenueForm venue={null} onClose={closeForm} />
        </div>
      )}
      {venues.isPending && <LoadingRows label={t("Venues.loading")} />}
      {venues.isError && (
        <Alert className="max-w-lg" variant="destructive">
          <AlertDescription>
            {t("Venues.loadFailed")}{" "}
            <Button variant="link" className="h-auto p-0" onClick={() => void venues.refetch()}>
              {t("Common.tryAgain")}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {venues.data?.length === 0 && editing !== "new" && (
        <Empty className="border border-dashed bg-card/60">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <MapPinIcon />
            </EmptyMedia>
            <EmptyTitle>{t("Venues.none")}</EmptyTitle>
            <EmptyDescription>{t("Venues.noneBody")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {venues.data && venues.data.length > 0 && (
        <ul className="grid gap-3" aria-label={t("Venues.title")}>
          {venues.data.map((venue) => (
            <li key={venue.id} className="rounded-2xl border bg-card p-4">
              {editing === venue.id ? (
                <VenueForm venue={venue} onClose={closeForm} />
              ) : (
                <div className="flex items-start justify-between gap-4">
                  <div className="grid min-w-0 gap-1 [overflow-wrap:anywhere]">
                    <h2 className="font-semibold">{venue.name}</h2>
                    <p className="text-sm text-muted-foreground">{venue.address}</p>
                    {venue.directions && (
                      <p className="mt-1 text-sm whitespace-pre-line">{venue.directions}</p>
                    )}
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t("Venues.edit", { name: venue.name })}
                      onClick={() => setEditing(venue.id)}
                    >
                      <PencilIcon aria-hidden="true" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t("Venues.deleteNamed", { name: venue.name })}
                      onClick={() => {
                        remove.reset();
                        setDeleting(venue);
                      }}
                    >
                      <Trash2Icon aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <AlertDialog open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("Venues.confirmDelete", { name: deleting?.name ?? "" })}
            </AlertDialogTitle>
            <AlertDialogDescription>{t("Venues.deleteBody")}</AlertDialogDescription>
          </AlertDialogHeader>
          {remove.isError && (
            <p role="alert" className="text-sm text-destructive">
              {t("Venues.deleteFailed")}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => deleting && remove.mutate(deleting)}
            >
              {t("Venues.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function VenueForm({ venue, onClose }: { venue: Venue | null; onClose: () => void }) {
  const t = useTranslations();
  const id = useId();
  const [name, setName] = useState(venue?.name ?? "");
  const [address, setAddress] = useState(venue?.address ?? "");
  const [directions, setDirections] = useState(venue?.directions ?? "");
  const [submitted, setSubmitted] = useState(false);
  const save = useMutation({
    mutationFn: () =>
      saveVenue(venue?.id ?? null, {
        name: name.trim(),
        address: address.trim(),
        directions: directions.trim() || null,
      }),
    onSuccess: (outcome) => {
      if ("venue" in outcome) onClose();
    },
  });
  const problem = save.data && "problem" in save.data ? save.data.problem : null;
  const nameTaken = problem === "VENUE_NAME_IN_USE" && t("Venues.nameTaken");

  return (
    <form
      className="grid max-w-md gap-5"
      aria-label={venue ? t("Venues.edit", { name: venue.name }) : t("Venues.new")}
      noValidate
      onSubmit={(submit) => {
        submit.preventDefault();
        setSubmitted(true);
        if (name.trim() && address.trim()) save.mutate();
      }}
    >
      <TextField
        id={`${id}-name`}
        name="name"
        label={t("Venues.name")}
        autoComplete="off"
        autoFocus
        maxLength={200}
        value={name}
        onChange={(value) => {
          setName(value);
          save.reset();
        }}
        onBlur={() => {}}
        error={submitted && !name.trim() ? t("Venues.nameRequired") : nameTaken || undefined}
      />
      <TextField
        id={`${id}-address`}
        name="address"
        label={t("Location.address")}
        autoComplete="off"
        maxLength={200}
        value={address}
        onChange={setAddress}
        onBlur={() => {}}
        error={submitted && !address.trim() ? t("DraftProblems.addressRequired") : undefined}
      />
      <TextField
        id={`${id}-directions`}
        name="directions"
        label={t("Location.directionsOptional")}
        kind="multiline"
        maxLength={2000}
        hint={t("Location.directionsHint")}
        value={directions}
        onChange={setDirections}
        onBlur={() => {}}
      />
      {(save.isError || problem === "VENUE_NOT_FOUND") && (
        <Alert variant="destructive">
          <AlertDescription>{problem ? t("Venues.gone") : t("Venues.saveFailed")}</AlertDescription>
        </Alert>
      )}
      <SaveBar sticky={false}>
        <Button type="submit" disabled={save.isPending}>
          {venue ? t("Venues.save") : t("Venues.add")}
        </Button>
        <Button type="button" variant="ghost" disabled={save.isPending} onClick={onClose}>
          {t("Common.cancel")}
        </Button>
      </SaveBar>
    </form>
  );
}
