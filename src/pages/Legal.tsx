import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, FileText } from '../components/icons';
import { api } from '../api';
import PageArt from '../components/PageArt';
import {
  BATTLE_WINDOW_RULE,
  BRACKET_RULE,
  CATEGORIES_RULE,
  CATEGORY_GUIDE,
  DISQUALIFY_RULE,
  FANPASS_RULE,
  FEE_RULE,
  HOST_PRICE_RULE,
  LENGTH_RULE,
  PAYOUT_PROCESS_RULE,
  PLACEMENT_DETAILS,
  PLACEMENT_RULE,
  PREDICTION_POINTS_RULE,
  PRIZE_FORMULA,
  TOURNAMENT_FREE_RULE,
  PRO_CREDITS_RULE,
  QUORUM_RULE,
  ROOM_DETAILS,
  ROOM_RULE,
  SPONSOR_RULE,
  STORE_DETAILS,
  TIE_RULE,
  TIP_FEE_RULE,
  TOURNAMENT_VOTE_RULE,
  UPLOAD_LIMITS,
  VOTE_RULE,
} from '../ruleCopy';

export type LegalDoc = 'how' | 'terms' | 'privacy' | 'rules' | 'copyright' | 'refunds' | 'contest';

interface SectionDetail {
  title: string;
  paragraphs?: string[];
  bullets?: string[];
}

interface Section {
  title: string;
  paragraphs?: string[];
  bullets?: string[];
  link?: { text: string; to: string };
  details?: SectionDetail[];
}

// Turns the first matching words in a paragraph into a real link.
function paragraphWithLink(text: string, link?: { text: string; to: string }) {
  if (!link || !text.includes(link.text)) return text;
  const at = text.indexOf(link.text);
  return (
    <>
      {text.slice(0, at)}
      <Link to={link.to} className="text-link">
        {link.text}
      </Link>
      {text.slice(at + link.text.length)}
    </>
  );
}

interface Doc {
  kicker: string;
  title: string;
  updated?: string;
  intro: string;
  summary?: string[];
  sections: Section[];
}

const UPDATED = 'December 31, 2026 (America/Chicago)';

// Shown on Copyright while no DMCA agent is configured. Matches the public notice below.
const COPYRIGHT_NO_AGENT_SUMMARY =
  'Think a song here uses your work without permission? Email support@songfaceoff.com with the song title or link and a short description.';

interface CopyrightAgentInfo {
  name: string;
  address: string;
  phone: string;
  email: string;
  configured: boolean;
}

const DOCS: Record<LegalDoc, Doc> = {
  how: {
    kicker: 'How it works',
    title: 'HOW THE STAGE WORKS',
    intro:
      'Song Face-Off is a place for song creators and fans. Two songs go on stage with no names. Fans listen, vote, and then the labels drop.',
    sections: [
      {
        title: 'For fans',
        bullets: [
          'Joining, chatting, and voting are free.',
          VOTE_RULE,
          'Money never buys votes or wins.',
          'After you vote, the labels drop and you see who made each song.',
          'You can also call the winner for points, send an optional tip, and use chat. A tip never counts as a vote.',
        ],
        details: [
          {
            title: 'Battle and tournament rules',
            bullets: [
              'In each battle, the songs from Artist A and Artist B play in full. The creator names, artist names, and category labels stay hidden.',
              QUORUM_RULE,
              TIE_RULE,
              BATTLE_WINDOW_RULE,
              TOURNAMENT_VOTE_RULE,
              'Paid private rooms buy host controls only: room name, logo, genre rule, entry price, and room nights. Hosts, moderators, and admins cannot vote in their own rooms and cannot remove a vote. Hosts and admins cannot enter their own rooms. Moderation never changes a vote or a result.',
            ],
          },
          {
            title: 'Tip fees',
            paragraphs: [TIP_FEE_RULE],
          },
        ],
      },
      {
        title: 'For creators',
        bullets: [
          'Upload your song and pick its label: AI, Hybrid, AI-Assisted or Organic.',
          'Songs battle their own genre. Open Genre is a choice.',
          'Your first regular battle is free.',
        ],
        details: [
          {
            title: 'Upload rules and labels',
            bullets: [
              UPLOAD_LIMITS,
              CATEGORIES_RULE,
              CATEGORY_GUIDE,
              'Battles use the same genre by default. Open Genre is a choice both songs make.',
              'You can battle in quick matches, challenges, rematches, tournaments, and weekly genre brackets.',
              'Weekend tournaments are free to enter. Cash prizes, when offered, are funded by the named sponsor or Song Face-Off. Entry fees never fund prizes.',
              'Creator Pro adds more uploads, analytics, a custom profile, a verified badge, and 4 battles monthly. It gives no tournament advantage. Artist Store is a separate add-on. You set your own prices and keep your song sales. The platform takes no cut on song sales.',
              'Genres include Country, Hip-Hop / Rap, Trap, Rock, Metal, Pop, R&B / Soul, Gospel / Christian, Valentine\'s Day, Comedy, Electronic, Folk / Americana, and What-cha-Wanna-call-it.',
            ],
          },
        ],
      },
      {
        title: 'Weekend tournaments',
        bullets: [
          TOURNAMENT_FREE_RULE,
          'The cash prize, who funds it (a named sponsor or Song Face-Off), and the champion and runner-up split show on the tournament page before anyone enters.',
          'Tournament prizes go to your wallet and use the same payout system as other earnings. They wait the 7-day hold before a payout request.',
        ],
        details: [
          {
            title: 'Bracket and vote rules',
            bullets: [BRACKET_RULE, TOURNAMENT_VOTE_RULE, BATTLE_WINDOW_RULE, TIE_RULE],
          },
          {
            title: 'Payout process',
            paragraphs: [PAYOUT_PROCESS_RULE],
          },
        ],
      },
      {
        title: 'Creator pricing',
        paragraphs: ['See every price on the Pricing page.'],
        link: { text: 'See all pricing', to: '/pricing' },
      },
      {
        title: 'Genres',
        paragraphs: ['13 genres, from Country to What-cha-Wanna-call-it. See all genres.'],
        link: { text: 'See all genres', to: '/genres' },
      },
      {
        title: 'Fair play',
        bullets: [
          'Money never buys votes or wins.',
          'One account, one vote per battle.',
        ],
        details: [
          {
            title: 'Paid features and fair play',
            bullets: [
              'One account, one vote per battle. Fake accounts and vote rings can be removed.',
              'Money buys stage, status, and access. It never buys votes or wins.',
              'Creator Pro, Fan Pass, and paid spotlights give no tournament advantage. No purchase can help anyone enter or win a tournament.',
              PLACEMENT_RULE,
              SPONSOR_RULE,
              'The full rule list is on the Community Rules page.',
            ],
          },
        ],
      },
      {
        title: 'Payments',
        paragraphs: ['Secure checkout by Stripe. Cancel monthly plans any time.'],
      },
    ],
  },

  terms: {
    kicker: 'Legal',
    title: 'TERMS OF SERVICE',
    updated: UPDATED,
    summary: [
      'These Terms are an agreement between you and Thunderclap Original for using Song Face-Off.',
      'You must be 13 or older. You must be 18 or older to use money features.',
      'You own your content and give us a license to show it on the site.',
      'Money never buys votes or wins.',
      'Prices, refunds and payouts follow these Terms and the Refunds page.',
    ],
    intro:
      'These Terms are an agreement between you and Thunderclap Original ("we", "us"), which runs Song Face-Off. By using the site, you agree to these Terms. If you do not agree, do not use the site.',
    sections: [
      {
        title: '1. Who can use the site',
        bullets: [
          'You must be at least 13 years old to use the site.',
          'You must be at least 18 years old, or the age of majority where you live, to use any money feature: paid entries, passes, tips, store sales, prizes, or payouts.',
          'You must not be suspended or removed from the site, and you must not use the site where the law forbids it.',
          'You must give true account information and keep your login private. You are responsible for what happens under your account.',
        ],
      },
      {
        title: '2. Your account and content',
        bullets: [
          'You own the songs, lyrics, covers, logos, and other content you upload ("your content").',
          'You give us a license to host, play, copy, resize, and show your content on the site and in share cards, clips, and previews to run the service. This license ends when you delete your content, except for copies already shared by others or kept for legal records.',
          'You promise that you own your content or have all rights and permissions needed. You must not upload covers, remixes, or samples unless you have a license. You must not upload another person\'s voice or likeness without permission.',
          CATEGORIES_RULE + ' ' + CATEGORY_GUIDE,
          'We may remove content, hide a song, or close an account that breaks these Terms or the Community Rules.',
        ],
      },
      {
        title: '3. Votes, battles, and fair play',
        bullets: [
          VOTE_RULE,
          FANPASS_RULE,
          TIE_RULE,
          BATTLE_WINDOW_RULE,
          TOURNAMENT_VOTE_RULE,
          'Money buys stage, status, and access. It never buys votes or wins.',
          ROOM_RULE + ' ' + ROOM_DETAILS,
          PLACEMENT_RULE + ' ' + PLACEMENT_DETAILS,
          SPONSOR_RULE,
          PREDICTION_POINTS_RULE,
          'Bots, fake accounts, vote buying, and vote rings are not allowed. Votes from them can be removed by the stage team, and accounts can be closed.',
          'We may fix clear errors in scores or results, and we may pause or cancel a battle if something breaks.',
        ],
      },
      {
        title: '4. Payments, prices, and billing',
        bullets: [
          'Prices show on the site before you pay. Current prices are: battle entry $5.00 per battle (first regular battle free), tournament entry is free for everyone, Creator Pro $9.99 per month (includes 4 battles monthly), Artist Store $4.99 per month (separate add-on, not included in Creator Pro), Fan Pass $4.99 per month, battle room $9.99 per 30 days with host-set room entry from $0.00 to $100.00 per song, Featured spotlight $4.99 for 24 hours or $9.99 for 72 hours, Prime Time spotlight $14.99 for 72 hours, tips $1.00 to $500.00, homepage sponsor slot $29.99 for 7 days, genre night sponsor slot $19.99 for 7 days, and battle sponsor slot $9.99 for 3 days.',
          HOST_PRICE_RULE,
          TOURNAMENT_FREE_RULE,
          BRACKET_RULE,
          FEE_RULE,
          TIP_FEE_RULE,
          PRO_CREDITS_RULE,
          UPLOAD_LIMITS,
          STORE_DETAILS,
          "Secure checkout by Stripe. Cards are never stored on Song Face-Off. Apple Pay and Google Pay show at checkout when available.",
          'Subscriptions renew each month until you cancel. You can manage or cancel a subscription with the Manage / Cancel Subscription button, which opens the Stripe Customer Portal.',
          'You can request a refund from your wallet page. Approved refunds return the full payment amount. We absorb the card fee. Approved refunds return to your card in 5 to 10 business days after approval.',
          'Fans join free to chat and vote. Creators pay to enter regular battles after one free first regular battle.',
        ],
      },
      {
        title: '5. Creator earnings and payouts',
        bullets: [
          'Tips, prizes, room entry fees, and song sales can add to your wallet as shown on the site. Tournament prizes use the same payout system as other earnings and wait the 7-day hold.',
          'Artist Store sales are paid to the creator. The platform takes no cut on song sales.',
          PAYOUT_PROCESS_RULE,
          'We may ask for identity checks before a payout. We may hold or deny a payout if we find fraud, fake votes, or a legal problem.',
          'You are responsible for your own taxes. We report prizes and payouts as the law requires.',
        ],
      },
      {
        title: '6. Contest and prize rules',
        paragraphs: ['Free tournaments and prizes follow the Contest and Prize Rules page, which is part of these Terms.'],
      },
      {
        title: '7. Copyright complaints',
        paragraphs: ['If you believe content on the site breaks your copyright, read the Copyright page. It explains how to send a takedown notice.'],
        link: { text: 'Copyright page', to: '/copyright' },
      },
      {
        title: '8. Limits on what we owe you',
        paragraphs: [
          'The site is offered "as is" and "as available". We work to keep it up and safe, but we do not promise it will always work, be error-free, or keep every song, chat, or score forever.',
          'To the fullest extent the law allows, we are not liable for lost profits, lost data, or indirect damages. Our total liability for any claim about the site is limited to the amount you paid us in the 3 months before the claim, or $50.00, whichever is more.',
          'Some places do not allow these limits, so some of them may not apply to you.',
        ],
      },
      {
        title: '9. Ending your use',
        bullets: [
          'You can stop using the site at any time. To delete your account, e-mail support@songfaceoff.com or use the Report button in the app and write "Delete my account" in the details.',
          'We can suspend or close an account that breaks these Terms, the Community Rules, or the law.',
          'Sections 2, 3, 4, 5, 8, and 10 stay in force after your account ends.',
        ],
      },
      {
        title: '10. Law and disputes',
        paragraphs: [
          'These Terms follow the laws of the State of Mississippi, USA. If we have a dispute, first e-mail support@songfaceoff.com or use the Report button in the app and write "Legal" in the details. Try to solve it in good faith for 30 days. If we cannot solve it, the dispute goes to the state or federal courts in Mississippi, USA, and you agree to their jurisdiction.',
        ],
      },
      {
        title: '11. Changes to these Terms',
        paragraphs: [
          'We may update these Terms. We change the date at the top and, for big changes, post a notice on the site. If you keep using the site after a change, you accept the new Terms.',
        ],
      },
      {
        title: '12. Contact',
        paragraphs: ['Questions about these Terms: e-mail support@songfaceoff.com or use the Report button in the app and write "Legal" in the details.'],
      },
    ],
  },

  privacy: {
    kicker: 'Legal',
    title: 'PRIVACY POLICY',
    updated: UPDATED,
    summary: [
      'We collect account data, content, use data, technical data and payment records.',
      'We use data to run the site, stop fraud and send notices you ask for.',
      'We share data with Render, Stripe, Resend and push services. We do not sell your data.',
      'We use browser storage to keep you logged in. We do not use advertising cookies.',
      'You can ask to see, correct, export or delete your data.',
    ],
    intro:
      'This policy explains what data Thunderclap Original collects, why, and the choices you have. Thunderclap Original runs Song Face-Off. It covers the website and the services in it.',
    sections: [
      {
        title: '1. Data we collect',
        bullets: [
          'Account data: email, name, handle, password (stored as a one-way hash), role, profile text, theme color, and birth date.',
          'Birth date: used only to check that you are 13 or older to use the site, and 18 or older to buy, sell, or earn.',
          'Content: songs you upload, cover art, lyrics, chat messages, reports, and category declarations.',
          'Use data: votes, predictions, battles, tips, purchases, points, badges, and notices you turn on.',
          'Technical data: hashed IP address for safety and duplicate-account checks, device and browser information, and push notification subscriptions.',
          'Payment data: payment records and receipts. Card numbers are handled by Stripe, not by us.',
        ],
      },
      {
        title: '2. Why we use data',
        bullets: [
          'To run your account, battles, votes, chat, and the wallet.',
          'To stop fake accounts, vote fraud, abuse, and copyright problems.',
          'To send notices you ask for, such as e-mail or phone notices.',
          'To keep records the law requires, such as payment, tax, and payout records.',
        ],
      },
      {
        title: '3. Who we share it with',
        bullets: [
          'Service providers that help us run the site: Render (hosting), Stripe (payments), Resend (e-mail), and push notification services from your browser and device maker (such as Google and Apple). We do not send text messages.',
          'Other users see your public profile, songs, votes after reveal, and chat messages.',
          'We share data when the law requires it or to protect rights and safety.',
          'We do not sell your personal data.',
        ],
      },
      {
        title: '4. Cookies and local storage',
        paragraphs: [
          'We use browser storage to keep you logged in and to run the installable app (PWA). We do not use advertising cookies.',
        ],
      },
      {
        title: '5. Your choices and rights',
        bullets: [
          'You can edit your name, bio, and profile settings at any time.',
          'You can ask to see, correct, export, or delete your data by e-mail to support@songfaceoff.com or through the Report button in the app. Write "Privacy request" in the details.',
          'If you live in a place with privacy laws, such as California or the EEA, you have the rights those laws give you. We do not treat you differently for using them.',
          'We keep account data while your account is open. After you ask us to delete your account, we remove your personal data within 30 days.',
          'We keep payment, tax, and payout records for 7 years, as the law requires. Safety records are kept for up to 2 years. Daily backups are replaced each day and kept no longer than 30 days.',
        ],
      },
      {
        title: '6. Children',
        paragraphs: ['The site is not for children under 13. If we learn that a child under 13 made an account, we will close it and delete the data.'],
      },
      {
        title: '7. Security and changes',
        paragraphs: [
          'We use passwords hashed with bcrypt and limit access to site management tools. No system is fully safe.',
          'We may update this policy. We change the date at the top and post a notice for big changes.',
        ],
      },
      {
        title: '8. Contact',
        paragraphs: ['Privacy questions: e-mail support@songfaceoff.com or use the Report button in the app and write "Privacy" in the details.'],
      },
    ],
  },

  rules: {
    kicker: 'Legal',
    title: 'COMMUNITY RULES',
    updated: UPDATED,
    summary: [
      'These rules are part of the Terms of Service.',
      'Use one account. Do not buy, sell or trade votes. Do not use bots.',
      'Post only songs and art you made or have permission to use.',
      'Keep chat civil. No threats, hate, spam or private data.',
      'We may remove content, remove votes or suspend accounts that break these rules.',
    ],
    intro: 'These rules keep the stage fair and safe for fans and creators. They are part of the Terms of Service.',
    sections: [
      {
        title: '1. Be fair',
        bullets: [
          'One account per person. Do not make extra accounts to vote or to get around a ban.',
          'Do not buy, sell, or trade votes. Do not use bots or scripts to vote, play, or chat.',
          'Do not team up to push votes or target another creator.',
          'Do not enter the same song twice or upload the same audio file again.',
        ],
      },
      {
        title: '2. Post only what is yours',
        bullets: [
          'Upload only songs and art you made or have permission to use.',
          "Do not upload another person's song, beat, or cover art.",
          'No covers, remixes, or samples without a license.',
          'No another person\'s voice, name, or face without permission.',
          CATEGORIES_RULE + ' ' + CATEGORY_GUIDE,
        ],
      },
      {
        title: '3. Keep chat civil',
        bullets: [
          'No threats, hate, slurs, or harassment.',
          'No sexual content with minors, and no illegal content of any kind.',
          'No spam, ads, or scam links.',
          'Do not share another person\'s private data (doxxing).',
          'No impersonating another person or the stage team.',
        ],
      },
      {
        title: '4. What happens when a rule breaks',
        bullets: [
          'We may remove content, hide a song, lock a chat, remove votes, or suspend an account.',
          'Repeat copyright or rule breaks can lead to a permanent ban.',
          'You can report a song, user, chat message, or label with the Report button.',
          'Reports are reviewed by the stage team. We may keep a record of reports and decisions.',
          'Room hosts and moderators cannot remove a vote. Moderation never changes a vote or a result. Only the stage team can remove votes from fake accounts, bots, or vote buying.',
        ],
      },
      {
        title: '5. Appeals',
        paragraphs: ['If you think a decision was wrong, e-mail support@songfaceoff.com or use the Report button in the app and write "Appeal" in the details. We review each appeal once.'],
      },
    ],
  },

  copyright: {
    kicker: 'Legal',
    title: 'COPYRIGHT AND TAKEDOWN',
    updated: UPDATED,
    summary: [
      'We remove content that breaks copyright when the owner sends a valid DMCA notice.',
      'Send copyright complaints to the designated agent listed on this page.',
      'A takedown notice must include your signature, the work, the link and your contact details.',
      'We close the accounts of repeat infringers. We may also close an account after one serious break.',
      'Send a notice only if you believe it is true.',
    ],
    intro:
      'We respect copyright. We remove content that breaks copyright when the owner sends a valid notice under the Digital Millennium Copyright Act (DMCA).',
    sections: [
      {
        title: '1. DMCA agent',
        paragraphs: [
          'The designated agent receives copyright complaints under the Digital Millennium Copyright Act (DMCA).',
        ],
        bullets: [
          "The listing needs the designated agent's full legal name, mailing address, phone number, and e-mail address.",
          'These same details must show on this page and be registered in the U.S. Copyright Office DMCA Designated Agent Directory. Registration costs $6 per filing and must be renewed every 3 years.',
        ],
      },
      {
        title: '2. What a takedown notice must include',
        bullets: [
          'Your signature (physical or electronic).',
          'The song or content you say is infringed.',
          'The web address or page on this site with the content you say is infringing.',
          'Your name, address, phone number, and e-mail.',
          'A statement that you believe in good faith the use is not allowed by the owner, its agent, or the law.',
          'A statement, under penalty of perjury, that the notice is true and that you own the work or are allowed to act for the owner.',
        ],
      },
      {
        title: '3. What a counter-notice must include',
        bullets: [
          'Your signature.',
          'The content that was removed and where it was before.',
          'A statement, under penalty of perjury, that you believe the content was removed by mistake or mistake of identity.',
          'Your name, address, and phone number, and a statement that you consent to the courts where you live (or where the site is located).',
        ],
      },
      {
        title: '4. Repeat infringers',
        paragraphs: [
          'We close the accounts of users who break copyright again and again. We may also close an account after one clear, serious break.',
        ],
      },
      {
        title: '5. False claims',
        paragraphs: ['Please send a copyright notice only if you believe it is true. The law treats false notices seriously.'],
      },
    ],
  },

  refunds: {
    kicker: 'Legal',
    title: 'REFUNDS AND BILLING',
    updated: UPDATED,
    summary: [
      'Monthly passes renew each month until you cancel.',
      'Cancel before the next renewal date with the Manage / Cancel Subscription button.',
      'You can request a refund from your wallet. Approved refunds return the full amount.',
      'Approved refunds return to your card in 5 to 10 business days after approval.',
      'If a payment fails, the item does not start and the card is not charged.',
    ],
    intro: 'This page explains prices, renewals, and refunds. Secure checkout by Stripe. Cards are never stored on Song Face-Off.',
    sections: [
      {
        title: '1. Prices',
        bullets: [
          'Battle entry: $5.00 per regular battle. First regular battle free. Tournament entry is free for everyone. Fans join free to chat and vote.',
          'Creator Pro: $9.99 per month. Includes up to 50 active songs and 4 battles monthly. Renews monthly until you cancel.',
          STORE_DETAILS,
          'Fan Pass: $4.99 per month. Adds status, access, and predictions only. Finals Night voting is free for every verified account. Fan Pass adds no vote gate and no extra vote weight.',
          'Battle room: $9.99 per 30 days. Host-set room entry is $0.00 to $100.00 per song. Buys host controls only. Public chat and voting are free for every account. Hosts and admins cannot enter their own rooms. Hosts, moderators, and admins cannot vote in their own rooms and cannot remove a vote.',
          'Paid spotlight: $4.99 for 24 hours or $9.99 for 72 hours. Prime Time spotlight: $14.99 for 72 hours. Paid spotlight is always labeled, never enters a song in a battle, and never buys votes, a win, or a better bracket position. One paid spotlight per song or battle. Paid spotlights cannot be booked after voting starts.',
          'Sponsor slots: homepage $29.99 for 7 days, genre night $19.99 for 7 days, and battle slot $9.99 for 3 days. Prices also show on the sponsor page before you pay.',
          'Tips: from $1.00 to $500.00. A tip never counts as a vote. ' + TIP_FEE_RULE,
        ],
      },
      {
        title: '2. Renewals and cancellation',
        bullets: [
          'Monthly passes renew each month until you cancel.',
          'You can cancel before the next renewal date with the Manage / Cancel Subscription button, which opens the Stripe Customer Portal.',
          'You keep the pass until the paid period ends.',
          'One-time items, such as battle entry or a room fee, do not renew.',
        ],
      },
      {
        title: '3. Refunds',
        bullets: [
          'You can request a refund from the payment receipt in your wallet.',
          'Approved refunds return the full payment amount. We absorb the card fee. No card fee is taken from your refund.',
          'Approved refunds return to your card in 5 to 10 business days after approval. Your bank may add a short extra time.',
          'If you leave a battle queue before a match, your battle entry is refunded automatically. A free first battle comes back instead.',
          'If a paid regular battle ends with zero valid votes, no winner is declared and each paying creator gets their full $5.00 battle entry refunded automatically to their card. If a creator used a free first battle or a Creator Pro battle credit, that credit is returned instead.',
          'Tournament entry is free, so there is no entry charge to refund. If a paid entry was charged before this change, it is refunded automatically to the card.',
          'If a tournament matchup is cancelled because it misses the 10 valid vote minimum after the one extension, both entries are removed. The creators can enter again with the same song.',
          'Our team reviews each refund request. You get a message with the decision.',
          'We may deny a refund in a case of clear abuse or fraud.',
        ],
      },
      {
        title: '4. Failed payments',
        paragraphs: ['If a payment fails, the item does not start and the card is not charged. A failed payment row in the money queue is not marked paid from the site. You can try again or e-mail our team about the charge.'],
      },
      {
        title: '5. Payouts',
        paragraphs: [PAYOUT_PROCESS_RULE],
      },
      {
        title: '6. Questions',
        paragraphs: ['E-mail support@songfaceoff.com or use the Report button in the app and write "Billing" in the details. Include the receipt code.'],
      },
    ],
  },

  contest: {
    kicker: 'Legal',
    title: 'CONTEST AND PRIZE RULES',
    updated: UPDATED,
    summary: [
      'Tournament entry is free for everyone. No purchase is necessary to enter or win.',
      'You must be 18 or older to enter.',
      'Cash prizes are funded by the sponsor named on the tournament page or by Song Face-Off. Entry fees never fund prizes.',
      'Winners are picked by fan votes in blind battles. A tournament battle needs at least 10 valid votes. Ties use one free replay.',
      'With no cash prize, the winner gets the Champion title, a badge, and a Hall of Fame spot.',
      'Winners may need to give tax information for larger prizes.',
    ],
    intro:
      'These rules cover free tournaments, prizes, and featured contests on Song Face-Off. These are skill contests. Winners are chosen by fan votes, not by chance.',
    sections: [
      {
        title: '1. Who can enter',
        bullets: [
          'You must be 18 years old or older, or the age of majority where you live.',
          'You need an account in good standing and an original song, or a song you have permission to use.',
          'Tournament entry is free for everyone. No purchase is necessary to enter or win.',
          'The start time, cash prize, who funds the prize, and the champion and runner-up split show on the tournament page before you enter.',
          'Creator Pro, Fan Pass, and paid spotlights give no tournament advantage.',
          'First regular battle free is for regular battles only. Creator Pro includes 4 battles monthly (regular battles only).',
          BRACKET_RULE,
        ],
      },
      {
        title: '2. Votes',
        paragraphs: [VOTE_RULE, FANPASS_RULE],
      },
      {
        title: '3. How winners are chosen',
        bullets: [
          'Fans listen and vote in blind battles. The song with the most valid votes wins that battle.',
          'In an 8-song bracket, winners move forward until one champion is left. Fans pick the winner of every battle by vote. The champion gets the Champion title, a tournament badge, and a Hall of Fame spot. If there is a cash prize, the champion and runner-up split it by the percentages shown on the tournament page.',
          'No random draw or lottery picks a winner. Winners are chosen by fan votes, not by chance. Tournament battles need at least 10 valid votes. Left and right song sides are placed at random, and placement never changes the result.',
          QUORUM_RULE,
          TIE_RULE,
          BATTLE_WINDOW_RULE,
          TOURNAMENT_VOTE_RULE,
          LENGTH_RULE,
          DISQUALIFY_RULE,
          'Votes from fake accounts, bots, or vote buying are removed. A result may be corrected if these changed it.',
          'The stage team\'s decisions on eligibility and results are final, but you can send an appeal through the Report button in the app and write "Appeal" in the details.',
        ],
      },
      {
        title: '4. Prizes and payment',
        bullets: [
          TOURNAMENT_FREE_RULE,
          'Each tournament page shows the cash prize amount, who funds it (a named sponsor or Song Face-Off), and the champion and runner-up split before anyone enters.',
          'Tournament prizes go to your wallet and use the same payout system as other earnings. They wait the 7-day hold before a payout request. Any tournament prize can be requested after the 7-day hold, even if it is under $10.00. The stage team sends the payout through PayPal or Cash App after a wallet request, as described in the Terms of Service and on the Refunds page.',
          'We may ask for identity checks before we pay a prize.',
          'We may withhold or take back a prize if we find fraud, fake votes, or a rule break.',
          'If a tournament is cancelled before the first battle, entry was free, so there is no entry fee to refund.',
          'If a tournament matchup is cancelled because it misses the 10 valid vote minimum after the one extension, both entries are removed. The matchup reruns only when both creators enter again with the same song.',
          'If a final replay is still undecided after the combined vote check, the prize is split equally between both finalists.',
        ],
      },
      {
        title: '5. Taxes',
        bullets: [
          'You are responsible for your own taxes on prizes.',
          'Winners may need to give tax information for larger prizes before the prize is paid.',
          'In the United States, we may ask for a Form W-9 and report prizes to the IRS on Form 1099-MISC when the law requires it (generally $2,000 or more in a year, for 2026).',
          'Winners outside the United States may need to give tax forms from their country.',
        ],
      },
      {
        title: '6. Paid rooms',
        paragraphs: [ROOM_RULE, ROOM_DETAILS],
      },
      {
        title: '7. Paid spotlight and sponsors',
        paragraphs: [PLACEMENT_RULE + ' ' + PLACEMENT_DETAILS, SPONSOR_RULE],
      },
      {
        title: '8. Payments',
        paragraphs: ['Tournament entry is free and needs no payment. Other paid features use secure checkout by Stripe. Cards are never stored on Song Face-Off. Paid features, prizes, and payouts follow these rules and the Terms of Service.'],
      },
    ],
  },
};

const ORDER: LegalDoc[] = ['how', 'terms', 'privacy', 'rules', 'copyright', 'refunds', 'contest'];

export default function Legal({ doc }: { doc: LegalDoc }) {
  const d = DOCS[doc];
  const [agent, setAgent] = useState<CopyrightAgentInfo | null>(null);
  const [agentLoading, setAgentLoading] = useState(doc === 'copyright');

  useEffect(() => {
    if (doc !== 'copyright') return;
    let active = true;
    setAgentLoading(true);
    api<{ agent: CopyrightAgentInfo; configured: boolean }>('/api/copyright')
      .then((res) => {
        if (active) setAgent({ ...res.agent, configured: !!res.configured });
      })
      .catch(() => {
        if (active) setAgent(null);
      })
      .finally(() => {
        if (active) setAgentLoading(false);
      });
    return () => {
      active = false;
    };
  }, [doc]);

  // Copyright keeps the short summary until a DMCA agent is configured.
  const summaryLines = doc === 'copyright' && !agent?.configured ? [COPYRIGHT_NO_AGENT_SUMMARY] : d.summary;

  // While the DMCA agent details are empty, visitors see only this short public notice.
  // Setup steps stay out of the public page; they live in the admin form.
  if (doc === 'copyright' && (agentLoading || !agent?.configured)) {
    return (
      <div className="container section legal-page">
        <div className="section-head">
          <div>
            <span className="section-kicker">
              <FileText size={14} /> {d.kicker}
            </span>
            <h1 className="display section-title">{d.title}</h1>
          </div>
          {d.updated && <p className="section-sub">Last updated: {d.updated}</p>}
        </div>
        <div className="card legal-card">
          {summaryLines && (
            <div className="legal-summary" aria-label="Summary">
              <strong>In short</strong>
              <ul>
                {summaryLines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          )}
          <p className="legal-intro">Copyright questions and takedown requests go to our support team.</p>
          <p>
            Email <a href="mailto:support@songfaceoff.com">support@songfaceoff.com</a>. Include the song title or page link and a short
            description of the issue. We review each message.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="container section legal-page">
      <div className="section-head">
        <div>
          <span className="section-kicker">
            <FileText size={14} /> {d.kicker}
          </span>
          <h1 className="display section-title">{d.title}</h1>
        </div>
        {d.updated && <p className="section-sub">Last updated: {d.updated}</p>}
        {doc === 'how' && <PageArt name="how-it-works" />}
      </div>

      <div className="card legal-card">
        {summaryLines && (
          <div className="legal-summary" aria-label="Summary">
            <strong>In short</strong>
            <ul>
              {summaryLines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        )}
        <p className="legal-intro">{d.intro}</p>
        {d.sections.map((s) => (
          <section key={s.title} className="legal-section">
            <h2>{s.title}</h2>
            {doc === 'copyright' && s.title === '1. DMCA agent' && (
              <div className="dmca-agent-box">
                {agentLoading ? (
                  <p>Loading the designated agent details…</p>
                ) : agent?.configured ? (
                  <>
                    <p><strong>Send copyright complaints to the designated agent:</strong></p>
                    <p><strong>Agent:</strong> {agent.name}</p>
                    <p><strong>Mailing address:</strong> {agent.address}</p>
                    <p><strong>Phone:</strong> {agent.phone}</p>
                    <p><strong>E-mail:</strong> <a href={`mailto:${agent.email}`}>{agent.email}</a></p>
                  </>
                ) : (
                  <p>
                    Current status: those four agent details are not yet filled in. Copyright contact now goes to{' '}
                    <a href="mailto:support@songfaceoff.com">support@songfaceoff.com</a>, or use the Report button in the app and write
                    "Copyright notice" in the details. Add the full agent details in Admin and register them with the U.S. Copyright Office.
                  </p>
                )}
              </div>
            )}
            {s.paragraphs?.map((p) => (
              <p key={p}>{paragraphWithLink(p, s.link)}</p>
            ))}
            {s.bullets && (
              <ul>
                {s.bullets.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            )}
            {s.details?.map((d) => (
              <details key={d.title} className="legal-details">
                <summary>{d.title}</summary>
                {d.paragraphs?.map((p) => (
                  <p key={p}>{p}</p>
                ))}
                {d.bullets && (
                  <ul>
                    {d.bullets.map((b) => (
                      <li key={b}>{b}</li>
                    ))}
                  </ul>
                )}
              </details>
            ))}
          </section>
        ))}
      </div>

      <nav className="legal-nav" aria-label="Legal pages">
        {ORDER.filter((k) => k !== doc).map((k) => (
          <Link key={k} to={`/${k === 'how' ? 'how-it-works' : k === 'rules' ? 'rules' : k === 'contest' ? 'contest-rules' : k}`} className="legal-link">
            {DOCS[k].kicker === 'Legal' ? DOCS[k].title : DOCS[k].kicker === 'How it works' ? 'How it works' : DOCS[k].title}
            <ArrowRight size={14} />
          </Link>
        ))}
      </nav>
    </div>
  );
}
