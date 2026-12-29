/** The second set's documents. Written after the engine was finished; run once. */
export const DOCUMENTS = {
  bikes: {
    rules: [
      ["hour-rate", "Hiring a hybrid bike costs £4.50 per hour on the hire charges page.", "wrong value"],
      ["day-rate", "The hire charges page gives the daily charge for a cargo bike as £32.00.", "wrong currency"],
      ["deposit-sum", "The hire charges page says a deposit of £50 is held against every hire.", "wrong value"],
      ["dear-order", "Showing the bikes dearest first puts the most expensive bike at the top.", "wrong order"],
      ["stock", "Every bike in the list shows how many are in stock.", "partly satisfied"],
      ["frame", "A bike's own page gives its frame size.", "empty value"],
      ["gears", "Opening a bike shows the number of gears it has.", "placeholder"],
      ["quay-hours", "The depots page says the Quay Street depot is open 08:00 to 18:00 on weekdays.", "wrong value"],
      ["helmets", "The depots page states that helmets are provided with every hire.", "opposite statement"],
      ["telephone", "On the account page the telephone field refuses letters and says why.", "no refusal"],
    ],
    unclear: ["Bikes should be comfortable to ride.", "A hire is refunded within three days of cancellation."],
  },
  school: {
    rules: [
      ["autumn", "The term dates page shows 4 September 2027 as the day the autumn term begins.", "wrong value"],
      ["autumn-end", "The term dates page shows the day the autumn term ends.", "placeholder"],
      ["inset", "The term dates page says the school is closed on training days.", "opposite statement"],
      ["day-filter", "Choosing a day on the clubs page leaves only the clubs that meet on that day.", "wrong entries kept"],
      ["years", "Each club on the clubs page shows the year groups it is for.", "partly satisfied"],
      ["hot-lunch", "A hot lunch costs £2.80 per day.", "wrong period"],
      ["free-lunch", "The lunches page says lunches are free for every child in Reception, Year 1 and Year 2.", "partly satisfied"],
    ],
    unclear: ["Children should enjoy their lunch.", "Reports are sent to parents twice a year."],
  },
  bank: {
    rules: [
      ["faster-limit", "The payment limits page gives the daily limit for a faster payment as £20,000.", "wrong value"],
      ["standing-limit", "The payment limits page shows the daily limit for a standing order.", "empty value"],
      ["debit-fee", "The cards page says the debit card has no monthly fee.", "belongs to another entity"],
      ["replace", "The cards page says a debit card is replaced in three working days.", "wrong value"],
      ["help-search", "Searching the help centre for address lists only the answers that mention an address.", "wrong entries kept"],
      ["nothing-found", "When a help centre search matches nothing, the page says that nothing matched.", "message missing"],
    ],
    unclear: ["The app should feel reassuring.", "A fraud report is answered within one hour."],
  },
};
