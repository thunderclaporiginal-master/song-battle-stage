// Shared rule copy so every public page states the same rules and prices.
// Keep these lines free of em dashes and in sync with server/config.ts.

export const VOTE_RULE =
  'Hear both songs, then vote. Both songs play in full. You do not know who made either one, or how. Your vote unlocks after 20 seconds on Artist A and 20 seconds on Artist B. One vote per account per battle.';

export const FEE_RULE =
  'First regular battle free, then $5.00 per battle. Tournament entry is $5.00. Creator Pro includes 4 battles monthly.';

export const FANPASS_RULE =
  'Fan Pass adds status, access, and predictions only. Finals Night voting is free for every verified account. Fan Pass adds no vote gate and no extra vote weight. Money never buys votes or wins.';

export const ARTIST_STORE_RULE =
  'Artist Store is a separate add-on at $4.99 per month. Creator Pro does not include Artist Store.';

export const CATEGORIES_RULE =
  'Categories: AI, Hybrid, AI-Assisted, Organic. Every creator declares one at upload.';

export const PRIZE_FORMULA =
  'How prizes work: each entry pays the card fee first (2.9% + $0.30). The rest goes into the prize pool. The platform takes 15% of the pool. The champion gets 70% of what is left. The runner-up gets 30%. Each winner pays their own taxes. Sponsor top up is 0%. Sponsors never add to the prize pool.';

export const PRIZE_EXAMPLE =
  'Worked example: 8 entries at $5.00. Card fee $0.45 per entry leaves $4.55. Pool: 8 x $4.55 = $36.40. Platform 15% = $5.46. Left = $30.94. Champion 70% = $21.66. Runner-up 30% = $9.28.';

export const ROOM_RULE =
  'Public chat and voting are free for every account. The paid private room ($9.99 per 30 days) buys host controls only: room name, logo, genre rule, entry price, and room nights. Hosts and moderators cannot remove a vote. Moderation never changes a vote or a result.';

export const PLACEMENT_RULE =
  'Paid placement is always labeled. It buys stage and reach only. It cannot pick an opponent, change Artist A and Artist B preview order, give an advantage, or affect matching. It never buys votes or wins.';

export const SPONSOR_RULE =
  'Sponsors do not pick or endorse winners. Sponsor slots buy stage and reach only, and never add votes.';

export const TIE_RULE =
  'Tie: if both songs have the same number of valid votes, the song with more plays wins. If plays are also tied, the stage draw picks the winner.';

export const QUORUM_RULE =
  'Quorum: a battle needs at least 1 valid vote to be decided by fans. With zero valid votes, the stage tie-break picks the winner.';

export const LENGTH_RULE =
  'Battle length by type: quick 5 minutes, open battle 8 minutes, genre and category 10 minutes, challenge 15 minutes, room 15 minutes, bracket 20 minutes, weekend 30 minutes, Finals Night 45 minutes, daily genre night 24 hours.';

export const DISQUALIFY_RULE =
  'If a finalist is disqualified after voting starts, the other finalist advances. The removed song gets no prize, and votes cast before the disqualification stay in the record.';
