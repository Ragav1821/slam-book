export interface OwnerPhoto {
  id: string;
  url: string;
  caption?: string;
}

export interface CustomVideoInfo {
  available: boolean;
  webmUrl: string | null;
  movUrl: string | null;
  mp4Url: string | null;
}

export interface SlamPage {
  id: string;
  content: string;
  memory: string;
  callMe: string;
  wish: string;
  sticker: string;
}

export interface VisitorEntry {
  id: string;
  name: string;
  nickname?: string | null;
  pages?: SlamPage[];
  photo?: string | null;
  createdAt: string;
  locked: boolean;
  pageCount: number;
  canRead: boolean;
}

export interface BookResponse {
  ownerName: string;
  ownerPhotos: OwnerPhoto[];
  customVideo: CustomVideoInfo;
  isOwner: boolean;
  activeVisitorId: string | null;
  entries: VisitorEntry[];
}
