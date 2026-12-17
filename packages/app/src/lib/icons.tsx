import type { ComponentType, SVGProps } from 'react';
import Search from 'reicon-react/icons/Search';
import Sliders from 'reicon-react/icons/Sliders';
import AlertTriangle from 'reicon-react/icons/AlertTriangle';
import AlertCircle from 'reicon-react/icons/AlertCircle';
import Check from 'reicon-react/icons/Check';
import Copy from 'reicon-react/icons/Copy';
import Refresh from 'reicon-react/icons/Refresh';
import ChevronDown from 'reicon-react/icons/ChevronDown';
import Xmark from 'reicon-react/icons/Xmark';
import ArrowUpRight from 'reicon-react/icons/ArrowUpRight';
import ArrowLeft from 'reicon-react/icons/ArrowLeft';
import ArrowRight from 'reicon-react/icons/ArrowRight';
import Sparkle from 'reicon-react/icons/Sparkle';
import Heart from 'reicon-react/icons/Heart';
import Filter from 'reicon-react/icons/Filter';
import Refresh2 from 'reicon-react/icons/Refresh2';
import Setting from 'reicon-react/icons/Setting';
import Globe from 'reicon-react/icons/Globe';
import Image from 'reicon-react/icons/Image';
import PlayCircle from 'reicon-react/icons/PlayCircle';
import Document from 'reicon-react/icons/Document';
import ShoppingBag from 'reicon-react/icons/ShoppingBag';
import GraduationCap from 'reicon-react/icons/GraduationCap';
import Messages from 'reicon-react/icons/Messages';
import MessageQuestion from 'reicon-react/icons/MessageQuestion';
import Notebook from 'reicon-react/icons/Notebook';
import BookOpen from 'reicon-react/icons/BookOpen';
import MoreH from 'reicon-react/icons/MoreH';
import Clock from 'reicon-react/icons/Clock';

type IconProps = SVGProps<SVGSVGElement>;
type Glyph = ComponentType<Omit<IconProps, 'color' | 'ref'>>;

// One icon family (Reicon outline). The box is 24px and transparent; the 24-unit glyph is drawn in a 32-unit
// viewBox, so it measures 18px, and a 2-unit stroke renders 1.5px.
const BOX = { width: 24, height: 24, viewBox: '-4 -4 32 32', 'aria-hidden': true, focusable: false } as const;
const icon = (Glyph: Glyph) => ({ className, ref: _ref, color: _color, strokeWidth: _strokeWidth, ...props }: IconProps) => (
  <Glyph {...BOX} strokeWidth={2} {...props} className={className ? `icon ${className}` : 'icon'} />
);

export const SearchIcon = icon(Search);
export const SlidersIcon = icon(Sliders);
export const TriangleAlertIcon = icon(AlertTriangle);
export const CircleAlertIcon = icon(AlertCircle);
export const CheckIcon = icon(Check);
export const CopyIcon = icon(Copy);
export const RotateIcon = icon(Refresh);
export const ChevronDownIcon = icon(ChevronDown);
export const CloseIcon = icon(Xmark);
export const ExternalLinkIcon = icon(ArrowUpRight);
export const ArrowLeftIcon = icon(ArrowLeft);
export const ArrowRightIcon = icon(ArrowRight);
export const SparkleIcon = icon(Sparkle);
export const HeartIcon = icon(Heart);
export const FilterIcon = icon(Filter);
export const SyncIcon = icon(Refresh2);
export const ToolsIcon = icon(Setting);
export const GlobeIcon = icon(Globe);
export const ImageIcon = icon(Image);
export const CirclePlayIcon = icon(PlayCircle);
export const NewspaperIcon = icon(Document);
export const ShoppingBagIcon = icon(ShoppingBag);
export const GraduationCapIcon = icon(GraduationCap);
export const MessagesSquareIcon = icon(Messages);
export const MessageCircleQuestionIcon = icon(MessageQuestion);
export const NotebookIcon = icon(Notebook);
export const BookOpenTextIcon = icon(BookOpen);
export const MoreIcon = icon(MoreH);
export const ClockIcon = icon(Clock);

// The authentic X brand mark, scaled to the same 18px glyph inside the 24px box.
export const XBrandIcon = ({ className, ...props }: IconProps) => (
  <svg {...BOX} viewBox="-42 -42.667 335 341.333" fill="currentColor" {...props} className={className ? `icon ${className}` : 'icon'}>
    <path d="M149.079 108.399L242.33 0h-22.098l-80.97 94.12L74.59 0H0l97.796 142.328L0 256h22.1l85.507-99.395L175.905 256h74.59L149.073 108.399zM118.81 143.58l-9.909-14.172l-78.84-112.773h33.943l63.625 91.011l9.909 14.173l82.705 118.3H186.3l-67.49-96.533z" />
  </svg>
);
