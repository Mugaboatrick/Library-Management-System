import {
  Bell,
  BookOpen,
  BookOpenCheck,
  ChartNoAxesCombined,
  Clock3,
  GraduationCap,
  Globe2,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  QrCode,
  Send,
  Users,
  WalletCards,
} from 'lucide-react';

// Verified copy for the public website.
//
// The hero, feature and contact copy already existed in the Welcome page — it
// has been lifted out so each public page renders the same words instead of a
// page inventing its own. The leadership copy below was supplied specifically
// for the public Home page.

export const HERO_SLIDES = [
  { src: '/hero/slide-1.jpg', alt: 'Rows of books on library shelves' },
  { src: '/hero/slide-2.jpg', alt: 'Classic bound volumes in a library collection' },
  { src: '/hero/slide-3.jpg', alt: 'Warm reading lights along a library aisle' },
  { src: '/hero/slide-4.jpg', alt: 'A modern library with curved shelves and galleries' },
  { src: '/hero/slide-5.jpg', alt: 'A stack of books ready for study' },
  { src: '/hero/slide-6.jpg', alt: 'A pile of well-read books' }
];

// Each hero image stays on screen this long. It is the only wait in the cycle —
// the crossfade runs concurrently and is shorter.
export const HERO_ROTATION_MS = 3000;

// Supplied copy and team portrait for the leadership/contact section on Home.
export const LEADERSHIP = {
  heading: 'Proven leadership.',
  paragraphs: [
    'In 2009, Susan Hollern’s life was changed forever when she heard Bishop Rucyahana and Immaculee Ilibagiza share about the 1994 genocide against the Tutsi.',
    'After several trips to the country, she moved on a vision to serve and equip Rwandan families and youth through education and agriculture.',
    'Under her direction, Hope Haven Rwanda has flourished into an organization educating over 2,000 students and employing more than 250 staff.',
    'Susan is joined at the school by a formidable core team of educators and academics who bring a wealth of experience in schools, universities and the private sector.'
  ],
  photo: {
    src: '/team/hope-haven-rwanda-team.png',
    alt: 'Five members of the Hope Haven Rwanda team standing together.',
    width: 917,
    height: 716
  },
  captionPrefix: 'The Hope Haven Rwanda Team (from left):',
  team: [
    { name: 'Priscillah Kembabazi', role: 'Director of Families' },
    { name: 'Fred Karangwa', role: 'School Director' },
    { name: 'Susan Hollern', role: 'Founder & President' },
    { name: 'Francis Sserukeeera', role: 'Director of Property & Facilities' },
    { name: 'Liz Ingabire', role: 'Managing Director' }
  ]
};

export const FEATURES = [
  { icon: QrCode, title: 'QR Card Login', desc: 'Every member gets a secure HMAC-signed QR card. Tap and scan to sign in instantly — no passwords needed.' },
  { icon: BookOpenCheck, title: 'Smart Borrowing', desc: 'Borrow and return books in seconds with live copy tracking. Know exactly what is on the shelf or checked out.' },
  { icon: Clock3, title: 'Overdue Alerts', desc: 'Automatic fine calculation with fair flat rates, day-by-day overdue tracking, and account blocking when limits are passed.' },
  { icon: BookOpen, title: 'Digital E-Books', desc: 'Read full e-books in the browser reader with built-in search — no extra app needed.' },
  { icon: Bell, title: 'Real-time Notifications', desc: 'Live updates stream over WebSocket so librarians see every borrow and return the moment it happens.' },
  { icon: ChartNoAxesCombined, title: 'Reports & Analytics', desc: 'Most-borrowed books, user composition, monthly trends and audit logs all in one clean dashboard.' }
];

export const STEPS = [
  { num: '1', icon: QrCode, title: 'Get Your QR Card', desc: 'The librarian creates a personalised QR card for your membership in a few clicks.' },
  { num: '2', icon: Send, title: 'Borrow & Return', desc: 'Scan in at the desk, take your books home, and return them when you are done.' },
  { num: '3', icon: WalletCards, title: 'Track & Pay', desc: 'Check your borrowings and fines online, and pay any balance right from your account.' }
];

export const ABOUT_POINTS = [
  {
    icon: Users,
    title: 'Members',
    text: 'scan their personal QR card at the desk to sign in and borrow books — no typing, no waiting.'
  },
  {
    icon: BookOpen,
    title: 'Librarians',
    text: 'manage books, members, fines and reports from one clean dashboard — plus receive live alerts as books move.'
  },
  {
    icon: Globe2,
    title: 'Everything online',
    text: 'for students and teachers: browse books, read e-books, see borrowings and pay fines from any device.'
  }
];

export const ABOUT_STATS = [
  { icon: Users, value: 'Students & Staff', sub: 'QR access for every member' },
  { icon: BookOpen, value: 'Physical + Digital', sub: 'Print books and e-books in one place' },
  { icon: Clock3, value: 'Auto Fines', sub: 'No more handwritten penalties' },
  { icon: Bell, value: 'Live Updates', sub: 'Real-time desk notifications' }
];

// The school's mission statement, exactly as supplied.
export const MISSION = {
  icon: BookOpen,
  title: 'Our Mission',
  paragraphs: [
    'Our mission is to empower children and students through reading, learning, and access to knowledge. At Hope Haven Library, we strive to provide a welcoming, safe, and inspiring environment where every learner can explore new ideas, develop a love for books, and reach their full academic potential.',
    'We are committed to providing quality educational resources that support classroom learning, encourage creativity and critical thinking, and nurture lifelong learning habits. Through our library, we aim to help every child grow in knowledge, confidence, character, and a passion for discovering new possibilities.'
  ]
};

// Official school contact details, as supplied by the school.
//
// Recorded exactly as provided — nothing here is invented, substituted or
// guessed. Where a value needed to be transformed for a link (the phone digits
// in a `tel:` href, a mailto: address) only the formatting characters were
// stripped; no country or area code was added.

export const SCHOOL = {
  name: 'Hope Haven Christian School',
  location: 'Kigali, Rwanda'
};

const GENERAL_PHONE = '(720) 900-1328';

export const CONTACT_GROUPS = [
  {
    id: 'general',
    title: 'General Inquiries',
    icon: Phone,
    rows: [
      {
        key: 'general-email',
        icon: Mail,
        label: 'Email',
        value: 'info@hopehavenrwanda.org',
        href: 'mailto:info@hopehavenrwanda.org'
      },
      {
        key: 'general-phone',
        icon: Phone,
        label: 'Phone',
        value: GENERAL_PHONE,
        // Formatting stripped from the number exactly as supplied — no
        // country code inferred.
        href: 'tel:7209001328'
      },
      {
        key: 'general-address',
        icon: MapPin,
        label: 'Address',
        value: '2417 N. Perry Park Road, Sedalia, CO 80135'
      }
    ]
  },
  {
    id: 'teaching',
    title: 'Teaching Positions',
    icon: GraduationCap,
    rows: [
      {
        key: 'careers-email',
        icon: Mail,
        label: 'Email',
        value: 'careers@hopehavenschool.org',
        href: 'mailto:careers@hopehavenschool.org'
      }
    ]
  },
  {
    id: 'enrollment',
    title: 'Enrollment Information',
    icon: GraduationCap,
    rows: [
      {
        key: 'website',
        icon: Globe2,
        label: 'Website',
        value: 'https://www.hopehavenschool.org/',
        href: 'https://www.hopehavenschool.org/',
        // Opened in a new tab, with rel="noopener noreferrer" applied where it
        // is rendered so the new page cannot reach back into this one.
        external: true
      }
    ]
  }
];

export const GENERAL_CONTACT = CONTACT_GROUPS[0].rows;

/** Every distinct tel:/mailto: address, for use by the compact footer. */
export const BRAND_CONTACT = {
  email: 'info@hopehavenrwanda.org',
  phone: GENERAL_PHONE,
  address: '2417 N. Perry Park Road, Sedalia, CO 80135'
};

export const CONTACT_ROWS = GENERAL_CONTACT.filter((row) => Boolean(row.value));

export const hasContact = CONTACT_GROUPS.length > 0;