import type { User } from './types';

export interface PresetLocation {
  id: string;
  city: string;
  label: string;
  address: string;
  lat: number;
  lng: number;
}

/**
 * Curated neighborhood presets placed inside each dataset city's real restaurant
 * coordinate bounds so distance and ETA feel realistic without relying on browser GPS.
 */
export const PRESET_LOCATIONS: PresetLocation[] = [
  // Bengaluru (lat 12.90–13.04, lng 77.52–77.66)
  { id: 'blr-indiranagar', city: 'Bengaluru', label: 'Indiranagar', address: '100 Feet Road, Indiranagar, Bengaluru', lat: 12.9719, lng: 77.6412 },
  { id: 'blr-koramangala', city: 'Bengaluru', label: 'Koramangala', address: '80 Feet Road, Koramangala, Bengaluru', lat: 12.9352, lng: 77.6245 },
  { id: 'blr-jayanagar', city: 'Bengaluru', label: 'Jayanagar', address: '4th Block, Jayanagar, Bengaluru', lat: 12.9250, lng: 77.5938 },
  { id: 'blr-hebbal', city: 'Bengaluru', label: 'Malleshwaram', address: '8th Cross, Malleshwaram, Bengaluru', lat: 13.0150, lng: 77.5850 },

  // Chennai (lat 13.01–13.16, lng 80.22–80.35)
  { id: 'chn-tnagar', city: 'Chennai', label: 'T. Nagar', address: 'Usman Road, T. Nagar, Chennai', lat: 13.0418, lng: 80.2341 },
  { id: 'chn-adyar', city: 'Chennai', label: 'Adyar', address: 'LB Road, Adyar, Chennai', lat: 13.0067, lng: 80.2565 },
  { id: 'chn-annanagar', city: 'Chennai', label: 'Anna Nagar', address: '2nd Avenue, Anna Nagar, Chennai', lat: 13.0850, lng: 80.2210 },
  { id: 'chn-egmore', city: 'Chennai', label: 'Egmore', address: 'Pantheon Road, Egmore, Chennai', lat: 13.0732, lng: 80.2609 },

  // Delhi (lat 28.55–28.69, lng 77.13–77.28)
  { id: 'del-cp', city: 'Delhi', label: 'Connaught Place', address: 'Inner Circle, Connaught Place, Delhi', lat: 28.6315, lng: 77.2167 },
  { id: 'del-hauzkhas', city: 'Delhi', label: 'Hauz Khas', address: 'Hauz Khas Village, Delhi', lat: 28.5494, lng: 77.2001 },
  { id: 'del-karolbagh', city: 'Delhi', label: 'Karol Bagh', address: 'Ajmal Khan Road, Karol Bagh, Delhi', lat: 28.6519, lng: 77.1909 },
  { id: 'del-lajpat', city: 'Delhi', label: 'Lajpat Nagar', address: 'Central Market, Lajpat Nagar, Delhi', lat: 28.5677, lng: 77.2433 },

  // Hyderabad (lat 17.32–17.47, lng 78.41–78.56)
  { id: 'hyd-banjara', city: 'Hyderabad', label: 'Banjara Hills', address: 'Road No 12, Banjara Hills, Hyderabad', lat: 17.4126, lng: 78.4482 },
  { id: 'hyd-secunderabad', city: 'Hyderabad', label: 'Secunderabad', address: 'SD Road, Secunderabad, Hyderabad', lat: 17.4399, lng: 78.4983 },
  { id: 'hyd-charminar', city: 'Hyderabad', label: 'Charminar', address: 'Laad Bazaar, Charminar, Hyderabad', lat: 17.3616, lng: 78.4747 },
  { id: 'hyd-begumpet', city: 'Hyderabad', label: 'Begumpet', address: 'Prakash Nagar, Begumpet, Hyderabad', lat: 17.4447, lng: 78.4664 },

  // Mumbai (lat 19.00–19.14, lng 72.80–72.96)
  { id: 'bom-bandra', city: 'Mumbai', label: 'Bandra West', address: 'Linking Road, Bandra West, Mumbai', lat: 19.0596, lng: 72.8295 },
  { id: 'bom-dadar', city: 'Mumbai', label: 'Dadar', address: 'Shivaji Park, Dadar, Mumbai', lat: 19.0178, lng: 72.8478 },
  { id: 'bom-andheri', city: 'Mumbai', label: 'Andheri East', address: 'Chakala, Andheri East, Mumbai', lat: 19.1136, lng: 72.8697 },
  { id: 'bom-chembur', city: 'Mumbai', label: 'Chembur', address: 'Diamond Garden, Chembur, Mumbai', lat: 19.0522, lng: 72.9005 },

  // Pune (lat 18.45–18.59, lng 73.79–73.94)
  { id: 'pnq-shivajinagar', city: 'Pune', label: 'Shivajinagar', address: 'FC Road, Shivajinagar, Pune', lat: 18.5308, lng: 73.8475 },
  { id: 'pnq-kp', city: 'Pune', label: 'Koregaon Park', address: 'Lane 6, Koregaon Park, Pune', lat: 18.5362, lng: 73.8939 },
  { id: 'pnq-kothrud', city: 'Pune', label: 'Kothrud', address: 'Paud Road, Kothrud, Pune', lat: 18.5074, lng: 73.8077 },
  { id: 'pnq-swargate', city: 'Pune', label: 'Swargate', address: 'Tilak Road, Swargate, Pune', lat: 18.5018, lng: 73.8636 },
];

export function presetsForCity(city: string): PresetLocation[] {
  return PRESET_LOCATIONS.filter((p) => p.city === city);
}

/** Matches the user's current coordinates/address to a preset label when close. */
export function activePresetForUser(user: User): PresetLocation | null {
  const inCity = presetsForCity(user.city);
  const exact = inCity.find(
    (p) => Math.abs(p.lat - user.lat) < 0.002 && Math.abs(p.lng - user.lng) < 0.002,
  );
  if (exact) return exact;
  return inCity.find((p) => user.address.toLowerCase().includes(p.label.toLowerCase())) ?? null;
}
