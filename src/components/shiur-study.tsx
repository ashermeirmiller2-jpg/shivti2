import type { ReactNode } from 'react';
import type { ListenerRecording } from '@/components/listener-provider';

type StudyInfo = { recordingId: string; title: string; rabbi?: string; rabbiHref?: string };
export function ShiurStudyProvider({ children }: { children: ReactNode }) { return children; }
export const useShiurStudy = () => ({ selectedId: undefined as string|undefined, open: (_info: StudyInfo, _trigger?: unknown) => {}, refresh: (_info: StudyInfo) => {} });
export const usePlayShiurForStudy = () => (_recording: ListenerRecording, _queue?: ListenerRecording[]) => {};
export function prefetchTranscript(_recordingId: string) { return Promise.resolve(null); }
export function ShiurStudy(_props: StudyInfo & {startOpen?: boolean; onPlay?: () => void}) { return null; }
