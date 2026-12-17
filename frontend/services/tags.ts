import { DriveVideo } from '../types';

export interface VideoTag {
  tag: string;
  count: number;
}

export interface VideoGroup {
  id: string;
  name: string;
  filterType?: 'tag' | 'folder' | 'format';
  filterValue?: string;
  count: number;
  totalSizeBytes: number;
  totalSizeFormatted: string;
  videos: DriveVideo[];
  hasMoreVideos?: boolean;
}

export function cleanVideoTitle(fileName: string): string {
  let cleaned = fileName.replace(/\.[a-zA-Z0-9]+$/, '');
  cleaned = cleaned.replace(/-(?:WORSHIPWIDE|Worshipwide)(?:[_-]\d+)?$/i, '');
  cleaned = cleaned.replace(/^(1080P|4K|SUPER_ULTRAWIDE|TRIPLE_ULTRAWIDE|ULTRAWIDE)-/i, '');
  cleaned = cleaned.replace(/-(1080P|4K|SUPER_ULTRAWIDE|TRIPLE_ULTRAWIDE|ULTRAWIDE)-/i, ' - ');
  cleaned = cleaned.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned || fileName;
}
