# Starters

A starter is a complete app to begin from, with its spec and generated code. Most come with sample records and pictures. Make one with `smithable new <folder> --starter <name>`, change it with [operations](change.md) or in your own words, or start it without the sample records with `--no-sample-data`. Seven starters have pages at [smithable.ai/starters](https://smithable.ai/starters). All fifteen are available with `smithable new`.

## CRM

*Customers and their orders for a sales team.*

![The customers list of the CRM starter](starters/crm-1.webp)
![A customer's page in the CRM starter](starters/crm-2.webp)

For a sales team that keeps track of customers and their orders. It shows records that point at each other (an order's customer, a customer's orders), a formula that works out the shipping cost, a status for each order, an account manager who owns each customer, two roles with different rights, invitations to the team, a button that merges two customers, and a custom action with its own code (scheduling follow-ups).

```sh
smithable new my-crm --starter crm
```

See it live: coming soon. Its page on smithable.ai: [smithable.ai/starters/crm](https://smithable.ai/starters/crm).

## Booking

*Classes or appointments people book, like a yoga studio's.*

![The landing page of the booking starter, Stillwater Yoga](starters/booking-1.webp)
![The class schedule a visitor sees](starters/booking-2.webp)

For a studio, a teacher or anyone who sells places in classes or sessions. Stillwater Yoga has a landing page with a cover picture, a gallery, a calculator ("would a monthly pass pay off?") and a contact form; a weekly class schedule that visitors can read; bookings with a capacity, so a full class takes no more; instructors with portraits; and a blog in Markdown. Reception signs in as `staff` and runs the day: the sessions, who comes to them and the messages. The owner, the administrator, also has the team, the settings and the website, and gets a mail each morning listing who comes today.

```sh
smithable new my-studio --starter booking
```

See it live: coming soon. Its page on smithable.ai: [smithable.ai/starters/booking](https://smithable.ai/starters/booking).

## Invoicing

*Clients and invoices, with their totals, for a freelancer.*

![The landing page of the invoicing starter, Invoicely](starters/invoicing-1.webp)
![An invoice in the invoicing starter](starters/invoicing-2.webp)

For a freelancer who sends invoices. Each user sees only their own clients and invoices; an invoice's lines work out their amounts and the invoice its total; the due date follows from the issue date; an overview page sums up what is owed; and a settings page holds the business details printed on every invoice.

```sh
smithable new my-invoices --starter invoicing
```

See it live: coming soon. Its page on smithable.ai: [smithable.ai/starters/invoicing](https://smithable.ai/starters/invoicing).

## Marketplace

*Listings people buy and sell, second-hand or handmade.*

![The catalog of the marketplace starter, Torget](starters/marketplace-1.webp)
![An item for sale, as a visitor sees it](starters/marketplace-2.webp)

For a place where people sell or give away things to each other. Torget's start page is the catalog, with search, filters (category, price, condition) and sorting; each item has several photos; members save the ones they like, keep a page of their own items, and send a seller a message from the item's page. A seller's new item appears once an admin has approved its photos on the Review page.

```sh
smithable new my-market --starter marketplace
```

See it live: coming soon. Its page on smithable.ai: [smithable.ai/starters/marketplace](https://smithable.ai/starters/marketplace).

## Status page

*Services and incidents, public for your users to check.*

![The public status page of the status starter, Northwind Status](starters/status-1.webp)
![An incident as the team edits it](starters/status-2.webp)

For a team that tells its users how its services are doing. Northwind Status shows each service's state on a public page with what is going on now, planned maintenance and recently resolved incidents; an incident moves through investigating, identified, monitoring and resolved, with a timeline of updates; and the incident history is public too. Under the services, a section of the starter's own code shows the last 90 days of each one, a bar a day, worked out from the incidents (`src/custom/sections/Uptime.tsx`, with its test): an example of a section no pattern covers. Uptime monitoring is not built in: the team opens the incidents.

```sh
smithable new my-status --starter status
```

See it live: coming soon. Its page on smithable.ai: [smithable.ai/starters/status](https://smithable.ai/starters/status).

## Support desk

*Requests that come in by mail, answered by your team in a conversation.*

![The cases of the support starter, Harbour Support, with their unread messages](starters/support-1.webp)
![A case's conversation, with the reply box](starters/support-2.webp)

For a small team that answers customers by mail. A mail to the support address becomes a case; the acknowledgement carries the case's number in its subject, and a reply to any of the case's mails joins it as a message, matched by its mail headers or by that number. On a case's page its messages read as a conversation, the customer's on one side and the team's on the other, with a reply box that mails the customer from the page; the cases list counts each case's messages and marks those you have not read, with an Unread filter. A case has a priority from 1 to 5 and needs an assignee once it is in progress or closed; agents take a case or give it to a colleague, and the customer's email address cannot be changed. The mailbox is a setting: on smithable.ai you connect one; self-hosted, your own receiver posts each mail to `/incoming/support` ([mail and calls in](incoming.md)).

```sh
smithable new my-support --starter support
```

See it live: coming soon.

## Food truck

*A menu for ordering ahead, the next stop and a catering enquiry form.*

![The kiosk starter, Kiosken: the public stop schedule under an evening photo of the truck](starters/kiosk-1.webp)
![The orders as the staff see them, with their status and Accept](starters/kiosk-2.webp)
![The public catering enquiry form beside a photo of burgers on a grill](starters/kiosk-3.webp)
![The ordering menu with pictured dishes, grouped by section](starters/kiosk-4.webp)

For a food truck, a café's takeaway or a bakery's pre-orders. Visitors open the menu, grouped by section with a picture and price for each dish, add what they want, and send it with their name and phone; the order gets a number they can say at the hatch. The prices are read again on the server, a dish sold out in the meantime is refused, and outside the opening hours the menu says when it opens. Staff see today's orders, accept, mark them ready and collected, or decline with a reason; the customer is mailed when the order is accepted, when it is ready and, with the reason, when it is declined, if they gave an email. Marking a dish sold out and back is one button.

```sh
smithable new my-truck --starter kiosk
```

In **Stops**, enter a venue, service times and an optional map link or menu for that stop. Mark it **Confirmed** when it is ready to show. Visitors see the next confirmed stop first, or **No stop planned** when the list is empty. They can still send a catering enquiry. Staff see enquiries and follow-up dates under **Catering enquiries**.

See it live: coming soon.

## Barbershop

*Customers book a barber's time; the shop sees its day, a column per barber.*

![A customer choosing a free time with the barbers starter, Harbour Cuts](starters/barbers-1.webp)
![The shop's day: each barber's appointments in a column](starters/barbers-2.webp)

For a barber, a hairdresser, a physiotherapist or anyone whose time is booked by the appointment. A customer signs in with a code by mail, chooses a service and a barber (or anyone), then a day and one of the free times: inside the shop's hours, outside the lunch break and a barber's time off, with ten minutes kept free after each appointment. Two customers taking the same time at once cannot both get it. The shop confirms each request, and the customer is mailed when it is made and when it is confirmed; they can cancel online until 12 hours before. The shop's day shows each barber's appointments side by side, and the week and the month are a click away.

```sh
smithable new my-shop --starter barbers
```

See it live: coming soon.

## Builder

*A builder's past work on show, and an estimate asked for from any of it.*

![A past project with its estimate request, as a visitor sees it, with the builder starter, Northshore Joinery](starters/builder-1.webp)
![The enquiries to follow up, with their status and the next date](starters/builder-2.webp)

For a joiner, a builder or any trade whose work is shown by what it has done. Visitors see the services and the past projects (the builder adds their own photos), and ask for an estimate from the project nearest what they want: their name, email, phone and a message. The enquiry is kept with the project it came from, filled in by the app and never by the visitor, and the builder is mailed. The builder follows each enquiry up, from contacted to a site visit, a quote, and won or lost, with the date of the next step.

```sh
smithable new my-firm --starter builder
```

See it live: coming soon.

## Painter

*A painter's jobs by surface, indoors and out, and a quote asked for from any of them.*

![Fairweather Painters landing page with its title and a grid of projects](starters/painter-3.webp)
![The public project list with photo covers and filters for surface and setting](starters/painter-1.webp)
![An example interior project with a large photo, thumbnails and a quote request](starters/painter-2.webp)

For a painter, a decorator or a trade where customers want to see the work. The landing page opens with a heading and a grid of recent projects. Each cover opens a project with its photos, a description of the work and a quote request. Visitors can also filter **Our work** by surface or by whether the work was indoors or out. The starter includes illustrative images and sample projects that you can replace with your own. Projects can still be shown without pictures. Staff follow enquiries from first contact through a site visit and a quote.

```sh
smithable new my-firm --starter painter
```

See it live: coming soon.

## A collection

*A catalogue of things with pictures, public to browse: books, plants, wine.*

![The landing page of the records starter](starters/records-1.webp)
![A record in the records starter](starters/records-2.webp)

The smallest starter: one kind of record and a public page that lists them. A good beginning for a collection, an inventory or anything you simply want to keep and show, and the quickest one to read if you want to see how a spec works.

```sh
smithable new my-collection --starter records
```

See it live: coming soon. Its page on smithable.ai: [smithable.ai/starters/records](https://smithable.ai/starters/records).

## An API

*Records behind an API, for programs and AI assistants. No public pages.*

![The tasks on the data page of the api starter, Team Tasks](starters/api-1.webp)
![Keys on the team page, with a call to copy](starters/api-2.webp)

An app for programs and AI assistants, with no public pages: projects, tasks with a status, a due date and who they are for, and notes, all reached through the API and the tools for assistants at `/mcp`. Its only screens are **Team**, where an administrator makes keys, and **Admin**, with every record. A key with the `assistant` role reads everything, adds and changes tasks and notes, and deletes nothing; complete and reopen are standard actions. Nothing is public: an assistant's memory is private.

```sh
smithable new my-tasks --starter api
```

See it live: coming soon. Its page on smithable.ai: [smithable.ai/starters/api](https://smithable.ai/starters/api).

## Restaurant

*A menu, service hours and table reservations.*

![Alder Quay restaurant landing page](starters/restaurant-1.webp)
![Restaurant text menu grouped by lunch and dinner, with prices and dietary labels](starters/restaurant-2.webp)

Alder Quay gives guests a text menu grouped by lunch and dinner, with dietary labels, prices and optional smaller portions. The menu and home page show today's service hours and links for booking a table and getting directions.

```sh
smithable new my-restaurant --starter restaurant
```

Create a seasonal menu in **Menus**, set its first and last serving days and add dishes to it. Change its status to **Published** when it's ready. The seasonal menu appears at the start of its first day in the restaurant's time zone. The regular menu returns at the end of its last day. If two seasonal menus overlap, the one with the later start date takes precedence.

In **Service hours**, enter a serving window for each weekday and service you offer. In **Venue details**, replace the sample table booking and directions links. Add your own photos to the home page's dining room cover and kitchen gallery, or remove both pictures in Studio for a text-only site.

## Business

*A small business's own site: what it does, its pictures, its people and how to reach it.*

![The landing page of the business starter, Northbay Accounting](starters/business-1.webp)
![The people of the business, as a visitor sees them](starters/business-2.webp)
![The messages visitors sent, with their status](starters/business-3.webp)

For a shop or a firm that needs a site of its own more than a system. Northbay Accounting, an accounting firm, has a landing page with what the business does, a gallery, its people, and its address with a map link, phone, email and opening hours beside a contact form; each person has a page of their own. What visitors write arrives under **Messages**, where it is marked answered. It comes with a privacy page.

```sh
smithable new my-site --starter business
```

See it live: coming soon.

## Product

*A product's public pages: what it does, and one worked sample.*

![The landing page of the product starter, Foldmark: the release-planning promise, three steps and the sample's sheets](starters/product-1.webp)
![The sample plan a visitor opens: the scope, the handoff and the release note for offline guides](starters/product-2.webp)

Foldmark explains a release-planning tool through one public sample. Open **Sample plan** to follow the scope, handoff and release note for offline guides. Both pages work without signing in.

```sh
smithable new my-product --starter product
```
