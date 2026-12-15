export interface BadgeRow {
  label: string;
  value: string;
}

export interface ResumeExperience {
  period: string;
  role: string;
  company: string;
  location: string;
  highlights: string[];
}

export interface ResumeEducation {
  period: string;
  degree: string;
  school: string;
  detail: string;
}

export interface ResumeSkillGroup {
  category: string;
  items: string[];
}

export interface ResumeAward {
  year: string;
  title: string;
  issuer: string;
}

export interface ResumeProfile {
  name: string;
  role: string;
  location: string;
  availability: string;
  summary: string;
  email: string;
  wechat: string;
  telegram?: string;
  website: string;
  experience: ResumeExperience[];
  education: ResumeEducation[];
  skills: ResumeSkillGroup[];
  awards: ResumeAward[];
}

export interface SiteConfig {
  site_title: string;
  wordmark: string;
  handwriting: string;
  scroll_hint: string;
  nav_studio: string;
  nav_portfolio: string;
  nav_resume: string;
  nav_admin: string;
  hero_plate_url: string;
  hero_cutout_url: string;
  badge_image_url: string;
  badge_photo_url: string;
  case_plate_url: string;
  transition_video_url: string;
  badge_title_line1: string;
  badge_title_line2: string;
  badge_year: string;
  badge_role: string;
  badge_rows: BadgeRow[];
  resume: ResumeProfile;
  updated_at?: string | null;
}

export interface PortfolioCase {
  id: number;
  order: number;
  title: string;
  client: string;
  category: string;
  year: string;
  rows: [string, string, string];
  desc_key: string;
  description: string;
  video_url: string;
  external_link: string;
}

export interface SiteContentPayload {
  config: SiteConfig;
  cases: PortfolioCase[];
}
