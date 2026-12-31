// Shared rule copy so every public page states the same rules and prices.
// Keep these lines free of em dashes and in sync with the server code.

export const VOTE_RULE =
  'Hear both songs, then vote. Both songs play in full. You do not know who made either one, or how. Your vote unlocks after 20 seconds on Artist A and 20 seconds on Artist B. One vote per account per battle. Songs keep playing in full after voting unlocks. Money never buys votes or wins.';

export const FEE_RULE =
  'First regular battle free, then $5.00 per battle. Tournament entry is free for everyone. Creator Pro includes 4 battles monthly.';

export const CREATOR_PRICING_RULE =
  'First regular battle free, then $5.00 per battle. Tournament entry is free for everyone. Creator Pro is $9.99 per month and includes 4 battles monthly.';

export const FANPASS_RULE =
  'Finals Night is free for every verified account: watch, chat, and vote. Fan Pass adds the private lounge, PASS badge, and Finals Night predictions only. Regular battle predictions stay free. There is no vote gate and no extra vote weight. Fan Pass gives no tournament advantage. Money never buys votes or wins.';

export const ARTIST_STORE_RULE =
  'Artist Store is a separate add-on at $4.99 per month. Creator Pro does not include Artist Store.';

export const CATEGORIES_RULE =
  'Categories: AI, Hybrid, AI-Assisted, Organic. Every creator declares one at upload and confirms the label is accurate.';

export const CATEGORY_GUIDE =
  'Hybrid means AI and human work are both central, for example an AI beat and hook with your own written and sung verses. AI-Assisted means a human-made song with AI tools as support, for example AI helped tune vocals or fix timing. Keep your prompts, project files, stems, or session notes as proof; the stage may ask for them in a review. A wrong label can be corrected, the song hidden, entry fees and prizes forfeited, and repeat mislabels can close the account.';

export const UPLOAD_LIMITS =
  'Upload limits: audio MP3, WAV, or M4A, 20 seconds to 8 minutes, max 20 MB. Cover JPG, PNG, or WebP, max 3 MB.';

export const TOURNAMENT_FREE_RULE =
  'Tournament entry is free for everyone. No purchase is needed to enter or win. Creator Pro, Fan Pass, and paid spotlights give no tournament advantage. Entry fees never fund prizes. Each cash prize is funded by the sponsor named on the tournament page or by Song Face-Off. The champion and runner-up split the prize by the percentages shown on the tournament page. Without a cash prize, the champion gets the Champion title, a tournament badge, and a Hall of Fame spot. Each winner pays their own taxes.';

export const PRIZE_FORMULA = TOURNAMENT_FREE_RULE;

export const BRACKET_RULE =
  'Bracket size: 8 songs. The bracket starts when 8 songs enter or the start time arrives, and it needs at least 3 songs. If 2 or fewer songs are entered at start time, the tournament is cancelled. With 3 to 7 songs, empty slots become byes and entered songs advance. With 3 or 4 songs the final has one song, so the champion gets the full cash prize and there is no runner-up prize. With 5 to 7 songs the final has two songs, so the champion and runner-up split the cash prize by the percentages shown on the tournament page.';

export const ROOM_RULE =
  'Public chat and voting are free for every account. The paid private room ($9.99 per 30 days) buys host controls only: room name, logo, genre rule, entry price, and room nights. Hosts, moderators, and admins cannot vote in their own rooms and cannot remove a vote. Moderation never changes a vote or a result.';

export const ROOM_DETAILS =
  'Two separate prices: Room rent is $9.99 per 30 days, paid by the host. Room entry is set by the host at $0.00 to $100.00 per song, paid by players. Refunds: a paid room entry is refunded in full if the host removes it before the night starts, or if the creator requests a refund from the wallet before the night starts. No refund after the night starts. Prize split: rooms have no prize pool and no winner cash share. Entry fees minus card fees all go to the host. The night champion gets the room title only. Host and admin entry: no. Hosts and admins cannot enter their own rooms. Other creators can enter when the room genre rule and entry price are met. Example: 2 entries at $2.00. Card fees are 2 x $0.36 = $0.72. Host gets $4.00 - $0.72 = $3.28.';

export const ROOM_RENT_RULE =
  'Room rent: $9.99 per 30 days, paid by the host. Entry fees minus card fees go to the host; the platform keeps the room rent. Hosts get host controls only; every host is reviewed first.';

export const ROOM_ENTRY_DETAILS =
  'Room entry is set by the host at $0.00 to $100.00 per song, paid by players. Refunds: a paid room entry is refunded in full if the host removes it before the night starts, or if the creator requests a refund from the wallet before the night starts. No refund after the night starts. Prize split: rooms have no prize pool and no winner cash share. The night champion gets the room title only. Host and admin entry: no. Hosts and admins cannot enter their own rooms. Other creators can enter when the room genre rule and entry price are met. Example: 2 entries at $2.00. Card fees are 2 x $0.36 = $0.72. Host gets $4.00 - $0.72 = $3.28.';

export const HOST_PRICE_RULE =
  'Host-set entry prices ($0.00 to $100.00 per song) apply only to hosted rooms. Regular battles use the standard price: first one free, then $5.00 per battle, or a Creator Pro credit.';

export const PLACEMENT_RULE =
  'Paid spotlight is always labeled. It buys stage and reach only. It never enters a song in a battle. It never enters or helps a song in a tournament. Battle entry is separate. It cannot pick an opponent, change Artist A and Artist B preview order, give an advantage, or affect matching. It never buys votes, a win, or a better bracket position.';

export const PLACEMENT_DETAILS =
  'Paid spotlight prices and time: $4.99 for 24 hours, $9.99 for 72 hours, or Prime Time spotlight $14.99 for 72 hours. Every paid spotlight shows the label "Paid spotlight". Prime Time also shows "Prime Time". The label shows on Home, the battle page, the song page, and the Stage. A paid spotlight never enters a song in a battle. Battle entry is separate: first regular battle free, then $5.00. Limit: one paid spotlight booking per song and one paid spotlight booking per battle. A second booking for the same song or the same battle is blocked. Paid spotlights cannot be booked after voting starts for that battle. A paid spotlight booked before voting starts may run during voting, but it cannot be renewed, stacked, extended, or replaced during that battle. Paid spotlight is only for a live battle or an active song.';

export const SPONSOR_RULE =
  'Sponsors do not pick or endorse winners. Sponsor slots buy stage and reach only, and never add votes. A tournament prize sponsor is named on the tournament page and funds the prize only. A sponsor never enters, helps, or picks a tournament winner.';

export const TIE_RULE =
  'Regular battle draw rule: if both songs have the same number of valid votes, a regular battle is a draw. There is no winner. Neither song gets a win or loss. Plays, listens, views, and shares never decide a winner. This draw rule is for regular battles only. Tournament ties use the separate tournament tie rule.';

export const QUORUM_RULE =
  'Quorum: a regular battle needs at least 1 valid vote. With zero valid votes there is no winner: no points, no prizes, and no place change. If a paid regular battle ends with zero valid votes, each paying creator gets their full battle entry fee refunded automatically to their card, or their free battle credit back if they used one.';

export const TOURNAMENT_VOTE_RULE =
  'Tournament vote rule: a tournament battle needs at least 10 valid votes before a winner can be declared. If a tournament battle ends with fewer than 10 valid votes, voting extends one time for the same length as the original voting window. If an original battle still has fewer than 10 valid votes after that extension, the matchup is cancelled and both entries are removed. The matchup reruns only when both creators enter again with the same song. Tournament tie: the same two songs play one free replay with fresh votes. A tournament replay also needs at least 10 valid votes. If a tournament replay ends with fewer than 10 valid votes, voting extends one time for the same length as the original voting window. If the replay is tied or still has fewer than 10 valid votes after that extension, the song with more total valid votes across both rounds and the replay advances, as long as the combined total reaches 10. In the final, if the replay is still undecided after the combined vote check, the combined prize is split equally between both finalists. In a non-final round, if the replay is still undecided after the combined vote check, the song entered into the tournament first advances. Plays, listens, views, and shares never decide a tournament winner. No random draw or random winner picks a tournament winner.';

export const BATTLE_WINDOW_RULE =
  'Battle window minimum: every battle window is the longer of its base length and the length of Artist A plus Artist B plus 120 seconds, using the actual song durations.';

export const LENGTH_RULE =
  'Battle length by type: quick 5 minutes, open battle 8 minutes, genre and category 10 minutes, challenge 15 minutes, room 15 minutes, bracket 20 minutes, weekend 30 minutes, Finals Night 45 minutes, daily genre night 24 hours.';

export const DISQUALIFY_RULE =
  'If a finalist is disqualified after voting starts, the other finalist advances. The removed song gets no prize, and votes cast before the disqualification stay in the record.';

export const TIP_FEE_RULE =
  'Tip fees: the card fee (2.9% + $0.30) comes off first. Then the artist gets 90% of the rest and the platform keeps 10% of the rest. Example: a $10.00 tip has a $0.59 card fee, $9.41 left, $8.47 to the artist, and $0.94 to the platform.';

export const PAYOUT_PROCESS_RULE =
  'Payout process: tips, song sales, tournament prizes, and room host earnings go to your wallet. Tournament prizes use the same payout system as other earnings and wait the 7-day hold before a payout request. The minimum payout is $10.00 for tips, song sales, and room host earnings. Any tournament prize can be requested after the 7-day hold, even if it is under $10.00. Open the Payouts tab on your wallet to request a payout and pick PayPal or Cash App. The stage team reviews the request and sends the money through that method. The payout is marked paid with the transfer reference after the money is sent. You can open a payout dispute from your wallet. The app does not send payouts by itself, and a payout is not marked paid until the stage team sends it.';

export const STORE_DETAILS =
  'Artist Store price: $4.99 per month, separate from Creator Pro. Song prices are $1.00 to $500.00. The artist keeps the price minus the card fee of 2.9% + $0.30. The platform takes 0%. Example: a $10.00 sale leaves the artist $9.41. Sales go to the wallet. Payout timing: new sale earnings wait 7 days, then a payout can be requested at $10.00 or more. The stage team sends the payout through the method picked in the wallet and records the transfer reference.';

export const STORE_FEES_DETAILS =
  'Song prices are $1.00 to $500.00. The artist keeps the price minus the card fee of 2.9% + $0.30. The platform takes 0%. Example: a $10.00 sale leaves the artist $9.41. Sales go to the wallet. Payout timing: new sale earnings wait 7 days, then a payout can be requested at $10.00 or more. The stage team sends the payout through the method picked in the wallet and records the transfer reference.';

export const PRO_CREDITS_RULE =
  'Creator Pro battle credits: up to 4 regular battle credits each calendar month (UTC). Credits do not roll over. Unused credits reset on the 1st of each month. Credits work on regular battles only, not tournament entry.';

export const PRO_DISCLOSURE =
  'Includes up to 50 active songs and 4 regular battle credits each calendar month. Credits do not roll over. Artist Store is not included in Creator Pro. Renews monthly. Cancel any time before renewal.';

export const PREDICTION_POINTS_RULE =
  'Prediction points: +25 voter points for each correct call. On AI group vs Organic battles, a correct call also adds +15 Best Ear points. Points are status only, have no cash value, and do not expire. A correct vote adds 10 points.';
