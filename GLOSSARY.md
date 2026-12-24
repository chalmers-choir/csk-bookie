# CSK Bookie

CSK Bookie handles ticket reservations and admission for Chalmers Sångkör performances.

## Language

**Event**:
A concert with a shared title, summary, body, image, Poster, Location, performing Subchoirs, public link, and ticket settings. A draft Event may have no Performances yet; guests see it once one of its Performances is published.
_Avoid_: Concert (except on the Choir website)

**Poster**:
The finished poster for an Event, shown whole. It is separate from the Event's image, which is a photo that pages may crop.
_Avoid_: Image (for the poster)

**Free-entry Event**:
An Event that guests attend without a Booking. It has no Price classes, capacity or Tickets.
_Avoid_: Free concert, non-ticketed Event

**Performance**:
A showing of an Event at a specific time and Location. A bookable Performance has its own capacity, booking window, publication, and admission. Guests reach it through the Event link.

**Location**:
The venue name and street address where a Performance takes place. An Event sets one Location, and a Performance may replace it with its own.
It can have directions that help guests find it.
_Avoid_: place

**Venue**:
A saved place with a name, address and directions that Organizers pick a Location from. The Location copies the values, so changing or deleting a Venue leaves Events as they are.

**Subchoir**:
One of Chalmers Sångkör's three choirs: Kammarkören, Manskören or Damkören. An Event names the Subchoirs that perform in it.
_Avoid_: Choir (for one of the three)

**Choir website**:
Chalmers Sångkör's public website. It shows each published Event, and Bookie is the only source of its concerts.
_Avoid_: Main site, homepage

**Booking contact**:
The person whose name and email are associated with a booking and who receives the tickets for everyone in it.

**Booking**:
A confirmed reservation of one or more places for the same Performance. Its Tickets may belong to different Price classes. A single payment covers the Booking when payment is due.

**Price class**:
An Organizer-named ticket option for an Event with an online price and an optional higher door price. Classes share the capacity of the selected Performance. A Booking or Seat hold records the selected class names, prices, and quantities.

**Code-only Price class**:
A Price class with a single ticket price that a guest can select after applying a Discount code.

**Discount code**:
A shareable code that unlocks one Code-only Price class for an Event. It can expire or be disabled. Each code can have its own ticket limit shared across the Event’s Performances. Confirmed Bookings and active Seat holds count toward that limit.

**Seat hold**:
A temporary reservation of places for a guest during online checkout. After expiry, a late payment can still confirm a Booking if the Performance and any Discount code have enough places left.

**Ticket**:
One reserved place under a Booking. Each Ticket can be admitted independently.

**Ticket delivery**:
Emailing the issued Tickets for a Booking to its Booking contact. A resend delivers the same Tickets again.

**Door payment**:
The payment collected at the door that settles the total due for a Booking.

**Check-in**:
A recorded admission for one Ticket. Staff can undo a check-in made in error.

**Booking pause**:
A temporary stop to new bookings for a published Performance. Existing bookings and tickets remain valid.

**Organizer**:
Staff member who can manage Events, including how they appear on the Choir website, and run door operations across Events.

**Door Staff**:
Staff member who can look up Bookings, record door payments, and check in Tickets for Performances they are assigned to.

**Door Staff grant**:
Permission given by an Organizer to a named person to act as Door Staff for selected Performances of one Event. Access to each Performance ends six hours after it starts.

**Volunteer sign-in code**:
A reusable credential issued by Bookie for one named volunteer's Door Staff grant.

**Void Ticket**:
A Ticket that no longer admits anyone because it was cancelled, refunded or charged back. Its place goes back on sale unless it was already admitted.
_Avoid_: Deleted ticket, invalid ticket

**Cancellation**:
An Organizer's decision to void some or all of a Booking's unadmitted Tickets, with or without a Refund.

**Refund**:
Money returned for a Booking, either through Mollie or paid out manually and recorded in Bookie. A Refund made directly in Mollie is noticed and recorded too.

**Chargeback**:
A payment the guest's bank reversed. It voids the unused Tickets and puts the Booking under Review.
_Avoid_: Dispute (for the recorded outcome)

**Review**:
A Booking or paid checkout that Bookie cannot settle on its own and that waits for an Organizer's decision and note.
_Avoid_: Exception (for a single case)

**Admission list**:
A download of every valid Ticket for a Performance, kept to admit guests on paper if the door loses its connection.
