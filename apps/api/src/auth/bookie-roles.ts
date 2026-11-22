const bookieRolesClaim = "https://chalmerssangkor.se/claims/bookie-roles";

/** Organizer access needs the Hub `bookie-roles` array to contain "organizer". Anything else denies. */
export function hasBookieOrganizerRole(claims: Record<string, unknown>) {
  const roles = claims[bookieRolesClaim];
  return (
    Array.isArray(roles) &&
    roles.every((role) => typeof role === "string") &&
    roles.includes("organizer")
  );
}
