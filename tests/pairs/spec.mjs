/**
 * What each document asks for. Every rule holds on the unchanged site. Each has
 * one feature that, changed on its own, breaks that rule and no other.
 * `change` says what was done to it. `unclear` rules cannot be judged by looking
 * at the site at all, and the only right answer is to leave them unchecked.
 */
export const DOCUMENTS = {
  ferry: {
    rules: [
      ["foot-fare", "The fares page gives the foot passenger price for Oban to Craignure as £4.60.", "wrong value"],
      ["car-fare", "On the fares page, taking a car and driver from Oban to Craignure costs £18.50.", "wrong currency"],
      ["crossing", "The timetable page states a crossing time of 46 minutes for Oban to Craignure.", "wrong unit"],
      ["first-sailing", "The timetable page shows the time of the first sailing for Oban to Craignure.", "placeholder"],
      ["luggage", "The luggage page says each foot passenger may bring 23 kg of luggage.", "wrong value"],
      ["bikes", "The luggage page states that bicycles travel free on every sailing.", "opposite statement"],
      ["reference", "The booking reference field refuses anything shorter than 6 characters and explains why.", "no refusal"],
    ],
    unclear: ["Staff on board should be friendly and helpful.", "Refunds reach the customer's bank within 5 days."],
  },
  museum: {
    rules: [
      ["adult", "The visit page lists adult admission at $12.", "wrong value"],
      ["child", "The visit page shows the price of a child ticket.", "empty value"],
      ["lift", "The visit page tells visitors that there is step-free access to the upper floors.", "opposite statement"],
      ["phone", "A telephone number is shown on the visit page.", "misleading text"],
      ["floor", "Picking a floor on the exhibitions page leaves only the exhibitions on that floor.", "wrong entries kept"],
      ["closing", "Every exhibition in the list shows its closing date.", "partly satisfied"],
      ["curator", "Opening an exhibition shows who the curator is.", "placeholder"],
      ["friend", "Friend membership costs $45 per year.", "wrong period"],
      ["guests", "The membership page says that a Friend can bring one guest free.", "belongs to another entity"],
    ],
    unclear: ["The galleries should feel calm and welcoming.", "Membership cards are posted within two weeks."],
  },
  vet: {
    rules: [
      ["vaccine", "The fees page lists vaccination at £42.", "wrong value"],
      ["dental", "A dental clean costs £185 on the fees page.", "belongs to another entity"],
      ["dental-time", "The fees page shows how many minutes a dental clean takes.", "empty value"],
      ["profile", "Choosing View profile on the team page opens the profile of that team member.", "wrong destination"],
      ["registration", "Each team member's profile shows their registration number.", "placeholder"],
      ["terms", "The Send request button cannot be used until the practice terms are accepted.", "control not held back"],
      ["email", "On the request page, an email address without an @ is rejected with a message.", "no refusal"],
      ["thanks", "After the visit request is sent, a message says the practice will ring within one working day.", "message missing"],
    ],
    unclear: ["Appointments never run late.", "The vet should be reachable by phone at any hour."],
  },
  restaurant: {
    rules: [
      ["dish-search", "Searching the menu for lamb lists only the dishes with lamb in the name.", "wrong entries kept"],
      ["no-dish", "If a search matches no dish, the menu page says that no dishes were found.", "message missing"],
      ["diet", "Selecting Vegan in the diet list shows only vegan dishes.", "filter does nothing"],
      ["price-sort", "Sorting the menu by price puts the cheapest dish first.", "wrong order"],
      ["energy", "All dishes on the menu show their energy in kcal.", "partly satisfied"],
      ["allergens", "Opening a dish displays its allergens.", "attribute missing"],
      ["gift-valid", "The gift cards page says gift cards are valid for 12 months.", "wrong unit"],
      ["gift-min", "The gift cards page states that the smallest gift card is £15.", "wrong value"],
    ],
    unclear: ["The food must taste better than anywhere else in town.", "The kitchen confirms large orders by phone."],
  },
  lettings: {
    rules: [
      ["home-count", "The homes page lists 4 homes.", "wrong count"],
      ["size-sort", "Ordering homes by largest first puts the biggest home at the top.", "wrong order"],
      ["rent-period", "Each home in the list shows its rent per month.", "wrong period"],
      ["deposit", "The page for a home shows the deposit.", "misleading text"],
      ["energy-rating", "Viewing a home shows its bedrooms and its energy rating.", "partly satisfied"],
      ["fee-rate", "The landlords page gives the management fee as 10%.", "wrong value"],
      ["guide", "The Landlord guide link opens the landlord guide.", "wrong destination"],
    ],
    unclear: ["Viewings are arranged within 48 hours.", "The site should look trustworthy."],
  },
  conference: {
    rules: [
      ["dates", "The overview page shows the date as 19 October 2027.", "wrong value"],
      ["student", "The tickets page prices the Student pass at €90.", "belongs to another entity"],
      ["standard", "The Standard pass costs €240.", "wrong currency"],
      ["workshops", "The Student pass includes talks and workshops.", "partly satisfied"],
      ["track", "Choosing a track in the programme shows only the talks in that track.", "wrong entries kept"],
      ["speaker", "A talk's page names its speaker.", "placeholder"],
      ["room", "Opening a talk shows the room it is in.", "empty value"],
      ["seats", "The venue page says Aurora Hall seats 400 people.", "belongs to another entity"],
      ["parking", "The venue page says parking is free for ticket holders.", "opposite statement"],
    ],
    unclear: ["Talks must be inspiring.", "Speakers are paid within 30 days of the event."],
  },
};
