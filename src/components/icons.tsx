import { forwardRef } from 'react';
import {
  ArrowLeft as PhosphorArrowLeft,
  ArrowRight as PhosphorArrowRight,
  ArrowSquareOut as PhosphorArrowSquareOut,
  ArrowUUpLeft as PhosphorArrowUUpLeft,
  ArrowsClockwise as PhosphorArrowsClockwise,
  Bell as PhosphorBell,
  BellRinging as PhosphorBellRinging,
  CalendarBlank as PhosphorCalendarBlank,
  CalendarDots as PhosphorCalendarDots,
  Camera as PhosphorCamera,
  CaretDown as PhosphorCaretDown,
  ChartBar as PhosphorChartBar,
  Chat as PhosphorChat,
  ChatCircle as PhosphorChatCircle,
  Check as PhosphorCheck,
  CheckCircle as PhosphorCheckCircle,
  CheckSquareOffset as PhosphorCheckSquareOffset,
  Checks as PhosphorChecks,
  Circle as PhosphorCircle,
  Clock as PhosphorClock,
  ClockCounterClockwise as PhosphorClockCounterClockwise,
  CloudArrowUp as PhosphorCloudArrowUp,
  Copy as PhosphorCopy,
  CreditCard as PhosphorCreditCard,
  Crown as PhosphorCrown,
  Database as PhosphorDatabase,
  DeviceMobile as PhosphorDeviceMobile,
  DownloadSimple as PhosphorDownloadSimple,
  EnvelopeSimple as PhosphorEnvelopeSimple,
  Eye as PhosphorEye,
  EyeSlash as PhosphorEyeSlash,
  FileAudio as PhosphorFileAudio,
  FileText as PhosphorFileText,
  Flag as PhosphorFlag,
  Flame as PhosphorFlame,
  FloppyDisk as PhosphorFloppyDisk,
  Globe as PhosphorGlobe,
  HandCoins as PhosphorHandCoins,
  Headphones as PhosphorHeadphones,
  House as PhosphorHouse,
  Image as PhosphorImage,
  Info as PhosphorInfo,
  Key as PhosphorKey,
  Link as PhosphorLink,
  List as PhosphorList,
  Lock as PhosphorLock,
  LockOpen as PhosphorLockOpen,
  Medal as PhosphorMedal,
  Megaphone as PhosphorMegaphone,
  MicrophoneStage as PhosphorMicrophoneStage,
  MusicNotes as PhosphorMusicNotes,
  Palette as PhosphorPalette,
  PaperPlaneTilt as PhosphorPaperPlaneTilt,
  Pause as PhosphorPause,
  PencilSimple as PhosphorPencilSimple,
  Play as PhosphorPlay,
  PlusCircle as PhosphorPlusCircle,
  Prohibit as PhosphorProhibit,
  Radio as PhosphorRadio,
  Receipt as PhosphorReceipt,
  Scissors as PhosphorScissors,
  SealCheck as PhosphorSealCheck,
  ShareNetwork as PhosphorShareNetwork,
  ShieldCheck as PhosphorShieldCheck,
  ShieldWarning as PhosphorShieldWarning,
  ShoppingBag as PhosphorShoppingBag,
  SignOut as PhosphorSignOut,
  Sparkle as PhosphorSparkle,
  SpeakerHigh as PhosphorSpeakerHigh,
  Star as PhosphorStar,
  Sword as PhosphorSword,
  Target as PhosphorTarget,
  Ticket as PhosphorTicket,
  Trash as PhosphorTrash,
  Trophy as PhosphorTrophy,
  UploadSimple as PhosphorUploadSimple,
  User as PhosphorUser,
  UserCheck as PhosphorUserCheck,
  UserMinus as PhosphorUserMinus,
  UserPlus as PhosphorUserPlus,
  Users as PhosphorUsers,
  VideoCamera as PhosphorVideoCamera,
  Wallet as PhosphorWallet,
  Warning as PhosphorWarning,
  WarningCircle as PhosphorWarningCircle,
  X as PhosphorX,
} from '@phosphor-icons/react';
import type { Icon as PhosphorIcon, IconProps as PhosphorIconProps } from '@phosphor-icons/react';

export interface IconProps extends Omit<PhosphorIconProps, 'weight' | 'size'> {
  size?: number | string;
  strokeWidth?: number;
  absoluteStrokeWidth?: boolean;
}

// One icon style for the whole site: Phosphor duotone, same weight everywhere.
// Export names match the old icon names so pages swap the set without markup changes.
function make(name: string, Base: PhosphorIcon) {
  const Component = forwardRef<SVGSVGElement, IconProps>(function Icon(
    { size = 24, strokeWidth, absoluteStrokeWidth, ...rest },
    ref,
  ) {
    void strokeWidth;
    void absoluteStrokeWidth;
    return <Base ref={ref} size={size} weight="duotone" data-icon={name} {...rest} />;
  });
  Component.displayName = name;
  return Component;
}

export const AlertCircle = make('AlertCircle', PhosphorWarningCircle);
export const AlertTriangle = make('AlertTriangle', PhosphorWarning);
export const ArrowDownToLine = make('ArrowDownToLine', PhosphorDownloadSimple);
export const ArrowLeft = make('ArrowLeft', PhosphorArrowLeft);
export const ArrowRight = make('ArrowRight', PhosphorArrowRight);
export const Award = make('Award', PhosphorMedal);
export const BadgeCheck = make('BadgeCheck', PhosphorSealCheck);
export const Ban = make('Ban', PhosphorProhibit);
export const BarChart3 = make('BarChart3', PhosphorChartBar);
export const Bell = make('Bell', PhosphorBell);
export const BellRing = make('BellRing', PhosphorBellRinging);
export const CalendarClock = make('CalendarClock', PhosphorCalendarBlank);
export const CalendarDays = make('CalendarDays', PhosphorCalendarDots);
export const Camera = make('Camera', PhosphorCamera);
export const Check = make('Check', PhosphorCheck);
export const CheckCheck = make('CheckCheck', PhosphorChecks);
export const CheckCircle2 = make('CheckCircle2', PhosphorCheckCircle);
export const ChevronDown = make('ChevronDown', PhosphorCaretDown);
export const Circle = make('Circle', PhosphorCircle);
export const Clock = make('Clock', PhosphorClock);
export const Copy = make('Copy', PhosphorCopy);
export const CreditCard = make('CreditCard', PhosphorCreditCard);
export const Crown = make('Crown', PhosphorCrown);
export const Database = make('Database', PhosphorDatabase);
export const Download = make('Download', PhosphorDownloadSimple);
export const Edit3 = make('Edit3', PhosphorPencilSimple);
export const ExternalLink = make('ExternalLink', PhosphorArrowSquareOut);
export const Eye = make('Eye', PhosphorEye);
export const EyeOff = make('EyeOff', PhosphorEyeSlash);
export const FileAudio = make('FileAudio', PhosphorFileAudio);
export const FileText = make('FileText', PhosphorFileText);
export const Flag = make('Flag', PhosphorFlag);
export const Flame = make('Flame', PhosphorFlame);
export const Globe2 = make('Globe2', PhosphorGlobe);
export const HandCoins = make('HandCoins', PhosphorHandCoins);
export const Headphones = make('Headphones', PhosphorHeadphones);
export const History = make('History', PhosphorClockCounterClockwise);
export const Home = make('Home', PhosphorHouse);
export const Image = make('Image', PhosphorImage);
export const Info = make('Info', PhosphorInfo);
export const KeyRound = make('KeyRound', PhosphorKey);
export const Link2 = make('Link2', PhosphorLink);
export const Lock = make('Lock', PhosphorLock);
export const LogOut = make('LogOut', PhosphorSignOut);
export const Mail = make('Mail', PhosphorEnvelopeSimple);
export const Megaphone = make('Megaphone', PhosphorMegaphone);
export const Menu = make('Menu', PhosphorList);
export const MessageCircle = make('MessageCircle', PhosphorChatCircle);
export const MessageSquare = make('MessageSquare', PhosphorChat);
export const Mic2 = make('Mic2', PhosphorMicrophoneStage);
export const Music2 = make('Music2', PhosphorMusicNotes);
export const Palette = make('Palette', PhosphorPalette);
export const Pause = make('Pause', PhosphorPause);
export const Play = make('Play', PhosphorPlay);
export const PlusCircle = make('PlusCircle', PhosphorPlusCircle);
export const Radio = make('Radio', PhosphorRadio);
export const Receipt = make('Receipt', PhosphorReceipt);
export const ReceiptText = make('ReceiptText', PhosphorReceipt);
export const RefreshCw = make('RefreshCw', PhosphorArrowsClockwise);
export const Save = make('Save', PhosphorFloppyDisk);
export const Scissors = make('Scissors', PhosphorScissors);
export const Send = make('Send', PhosphorPaperPlaneTilt);
export const Share2 = make('Share2', PhosphorShareNetwork);
export const ShieldAlert = make('ShieldAlert', PhosphorShieldWarning);
export const ShieldCheck = make('ShieldCheck', PhosphorShieldCheck);
export const ShoppingBag = make('ShoppingBag', PhosphorShoppingBag);
export const Smartphone = make('Smartphone', PhosphorDeviceMobile);
export const Sparkles = make('Sparkles', PhosphorSparkle);
export const Star = make('Star', PhosphorStar);
export const Swords = make('Swords', PhosphorSword);
export const Target = make('Target', PhosphorTarget);
export const Ticket = make('Ticket', PhosphorTicket);
export const Trash2 = make('Trash2', PhosphorTrash);
export const Trophy = make('Trophy', PhosphorTrophy);
export const Undo2 = make('Undo2', PhosphorArrowUUpLeft);
export const Unlock = make('Unlock', PhosphorLockOpen);
export const Upload = make('Upload', PhosphorUploadSimple);
export const UploadCloud = make('UploadCloud', PhosphorCloudArrowUp);
export const User = make('User', PhosphorUser);
export const UserCheck = make('UserCheck', PhosphorUserCheck);
export const UserPlus = make('UserPlus', PhosphorUserPlus);
export const UserX = make('UserX', PhosphorUserMinus);
export const Users = make('Users', PhosphorUsers);
export const Video = make('Video', PhosphorVideoCamera);
export const Volume2 = make('Volume2', PhosphorSpeakerHigh);
export const Vote = make('Vote', PhosphorCheckSquareOffset);
export const Wallet = make('Wallet', PhosphorWallet);
export const X = make('X', PhosphorX);

export function IconGradientDefs() {
  return (
    <svg className="icon-gold-defs" width="0" height="0" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="sbs-gold-icon-gradient" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fff2bd" />
          <stop offset="46%" stopColor="#ffd778" />
          <stop offset="100%" stopColor="#c9861a" />
        </linearGradient>
      </defs>
    </svg>
  );
}
