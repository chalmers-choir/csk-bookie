# CSK Bookie

CSK Bookie handles ticket reservations and admission for Chalmers Sångkör performances.

## Language

**Event**:
One bookable performance with its own venue, start time, and ticket capacity. Repeat performances are separate Events.

**Booking contact**:
The person whose name and email are associated with a booking and who receives the tickets for everyone in it.

**Booking**:
A confirmed reservation of one or more places for the same Event. Its Tickets share one price per place, and a single payment covers the Booking when payment is due.

**Seat hold**:
A temporary reservation of places for a guest during online checkout. A confirmed payment converts the hold to a Booking while the hold is active.

**Ticket**:
One reserved place under a Booking. Each Ticket can be admitted independently.

**Ticket delivery**:
Emailing the issued Tickets for a Booking to its Booking contact. A resend delivers the same Tickets again.

**Door payment**:
The payment collected at the door that settles the total due for a Booking.

**Check-in**:
A recorded admission for one Ticket. Staff can undo a check-in made in error.

**Booking pause**:
A temporary stop to new bookings for a published Event. Existing bookings and tickets remain valid.

**Organizer**:
Staff member who can manage Events and run door operations across Events.

**Door Staff**:
Staff member who can look up Bookings, record door payments, and check in Tickets for Events they are assigned to.

**Door Staff grant**:
Permission given by an Organizer to a named person to act as Door Staff for one Event.

**Volunteer sign-in code**:
A reusable credential issued by Bookie for one named volunteer's Door Staff grant.
