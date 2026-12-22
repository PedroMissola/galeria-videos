export interface VideoMediaMetadata {
  width?: number;
  height?: number;
  durationMillis?: string | number;
}

export type ResolutionCategory =
  | 'all'
  | '1080P'
  | '4K'
  | '1440P'
  | '720P'
  | 'ULTRAWIDE'
  | 'SUPER_ULTRAWIDE'
  | 'TRIPLE_ULTRAWIDE'
  | '9:16'
  | '1:1'
  | '4:3'
  | 'CORRUPTED'
  | 'ultrawide'
  | '4k'
  | '1440p'
  | '1080p'
  | '720p'
  | 'vertical';

export interface DriveVideo {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  sizeBytes: number;
  createdTime?: string;
  modifiedTime?: string;
  thumbnailLink?: string;
  webViewLink?: string;
  webContentLink?: string;
  iconLink?: string;
  videoMediaMetadata?: VideoMediaMetadata;
  parents?: string[];
  folderId?: string;
  folderName: string;
  folderPath: string;
  
  // Computed fields
  width: number;
  height: number;
  aspectRatio: number; // width / height
  aspectRatioLabel: string;
  resolutionLabel: string;
  isUltrawide: boolean;
  is4K: boolean;
  is1440p: boolean;
  is1080p: boolean;
  is720p: boolean;
  isVertical: boolean;
  isSquare?: boolean;
  is4_3?: boolean;
  aspectRatioKey?: string;
  resolutionKey?: string;
  formatKey?: string;
  isFavorite?: boolean;
  versionsCount?: number;
  durationSeconds: number;
  durationFormatted: string;
  sizeFormatted: string;

  // Pipeline Processed Entities
  nomePrincipal?: string;
  formatoResolucao?: string;
  tagsExtraidas?: string[];
  categoriaAgrupamento?: string;
  extensao?: string;

  // ML 3-Layer fields
  cleanName?: string;
  mlFamily?: string;
  mlSubfamily?: string;
  functionalCategory?: string;
  colors?: string[];
  modifiers?: string[];
  language?: string;
  mediaStatus?: 'valid' | 'corrupted';
  nameFormatMismatch?: boolean;
}

export interface DriveFolder {
  id: string;
  name: string;
  parentId?: string;
  path: string;
  videoCount?: number;
}

export type SortOption =
  | 'upload-newest'
  | 'upload-oldest'
  | 'name-asc'
  | 'name-desc'
  | 'resolution-desc'
  | 'resolution-asc'
  | 'size-desc'
  | 'duration-desc'
  | 'newest'
  | 'oldest';
