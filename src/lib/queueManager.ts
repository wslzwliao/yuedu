import type { Illustration, ImageEndpoint, QueueTask } from '../types';
import { saveIllustration } from './db';
import { compressImageDataUrl } from './imageCompress';

type Listener = (tasks: QueueTask[], newIllustration?: Illustration) => void;

class ImageQueueManager {
  private tasks: QueueTask[] = [];
  private activePerEndpoint = new Map<string, number>();
  private endpointsProvider: () => ImageEndpoint[] = () => [];
  private listeners = new Set<Listener>();

  setEndpointsProvider(provider: () => ImageEndpoint[]) {
    this.endpointsProvider = provider;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener([...this.tasks]);
    return () => this.listeners.delete(listener);
  }

  private emit(newIllustration?: Illustration) {
    const snapshot = [...this.tasks];
    this.listeners.forEach((fn) => fn(snapshot, newIllustration));
  }

  getTasks(): QueueTask[] {
    return [...this.tasks];
  }

  enqueue(taskInput: Omit<QueueTask, 'id' | 'status' | 'createdAt'>): QueueTask {
    const task: QueueTask = {
      ...taskInput,
      id: `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      status: 'queued',
      createdAt: Date.now(),
    };
    this.tasks = [task, ...this.tasks];
    this.emit();
    this.pump();
    return task;
  }

  removeTask(id: string) {
    this.tasks = this.tasks.filter((t) => t.id !== id || t.status === 'running');
    this.emit();
  }

  clearFinished() {
    this.tasks = this.tasks.filter((t) => t.status === 'queued' || t.status === 'running');
    this.emit();
  }

  retryTask(id: string) {
    const found = this.tasks.find((t) => t.id === id);
    if (!found || found.status !== 'error') return;
    found.status = 'queued';
    found.error = undefined;
    this.emit();
    this.pump();
  }

  private pump() {
    const endpoints = this.endpointsProvider();
    const endpointMap = new Map(endpoints.map((ep) => [ep.id, ep]));

    for (const task of [...this.tasks].reverse()) {
      if (task.status !== 'queued') continue;
      const endpoint = endpointMap.get(task.endpointId) || endpoints.find((e) => e.enabled);
      if (!endpoint) {
        task.status = 'error';
        task.error = '未找到可用的生图接入点';
        this.emit();
        continue;
      }
      const limit = Math.max(1, Math.min(8, Number(endpoint.concurrency) || 1));
      const runningCount = this.activePerEndpoint.get(endpoint.id) || 0;
      if (runningCount >= limit) continue;

      this.runTask(task, endpoint);
    }
  }

  private async runTask(task: QueueTask, endpoint: ImageEndpoint) {
    task.status = 'running';
    const currentCount = this.activePerEndpoint.get(endpoint.id) || 0;
    this.activePerEndpoint.set(endpoint.id, currentCount + 1);
    this.emit();

    try {
      const response = await fetch('/api/proxy/image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpointUrl: endpoint.url,
          apiKey: endpoint.apiKey,
          authHeaderMode: endpoint.authHeaderMode,
          payloadFormat: endpoint.payloadFormat,
          prompt: task.positivePrompt,
          negativePrompt: task.negativePrompt,
          model: task.model,
          width: task.width,
          height: task.height,
          steps: task.steps,
          scale: task.scale,
          sampler: task.sampler,
          noiseSchedule: task.noiseSchedule,
          seed: task.seed,
        }),
      });

      const payload = (await response.json()) as {
        imageDataUrl?: string;
        seed?: number;
        error?: string;
      };

      if (!response.ok || !payload.imageDataUrl) {
        throw new Error(payload.error || `生图失败 (${response.status})`);
      }

      const compressed = await compressImageDataUrl(payload.imageDataUrl, {
        format: 'webp',
        quality: 0.84,
        keepSmallerOnly: true,
      });

      const illustration: Illustration = {
        id: `ill-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        bookId: task.bookId,
        chapterId: task.chapterId,
        chapterIndex: task.chapterIndex,
        chapterTitle: task.chapterTitle,
        paragraphIndex: task.paragraphIndex,
        characterIds: task.characterIds,
        imageDataUrl: compressed.dataUrl,
        createdAt: Date.now(),
        recipe: {
          positivePrompt: task.positivePrompt,
          negativePrompt: task.negativePrompt,
          rawSelection: task.rawSelection,
          contextSnippet: task.contextSnippet,
          model: task.model,
          endpointName: endpoint.name,
          schemeName: task.schemeName,
          sampler: task.sampler,
          steps: task.steps,
          scale: task.scale,
          width: task.width,
          height: task.height,
          seed: typeof payload.seed === 'number' ? payload.seed : task.seed || 0,
          promptMode: task.promptMode,
          presetName: task.presetName,
        },
      };

      await saveIllustration(illustration);
      task.status = 'done';
      task.resultId = illustration.id;
      this.emit(illustration);
    } catch (err) {
      task.status = 'error';
      task.error = err instanceof Error ? err.message : '未知生图错误';
      this.emit();
    } finally {
      const updated = Math.max(0, (this.activePerEndpoint.get(endpoint.id) || 1) - 1);
      this.activePerEndpoint.set(endpoint.id, updated);
      this.pump();
    }
  }
}

export const imageQueue = new ImageQueueManager();
