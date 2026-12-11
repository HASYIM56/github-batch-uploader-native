import type {
  IGitHubUploadProvider,
  UploadMethodDescriptor,
  UploadMethodId,
} from './IGitHubUploadProvider';

export const DEFAULT_UPLOAD_METHOD_ID: UploadMethodId = 'legacy_default';
export const OCTOKIT_NET_UPLOAD_METHOD_ID: UploadMethodId =
  'github_batch_octokit_net';

const UPLOAD_METHOD_STORAGE_KEY = 'gbu-upload-method';

export const LEGACY_METHOD_DESCRIPTOR: UploadMethodDescriptor = {
  id: DEFAULT_UPLOAD_METHOD_ID,
  displayName: 'Default Batch Upload (Legacy)',
  shortLabel: 'Default (Legacy)',
  description:
    'Metode upload bawaan aplikasi menggunakan pipeline GitHub Git Trees eksisting.',
  runtimeNote:
    'Berjalan identik dengan sistem lama (Room + BatchUploadForegroundService/Worker di Android, Web Sync di browser).',
  isDefault: true,
  capabilities: {
    supportsMultiFile: true,
    supportsFolderHierarchy: true,
    supportsPauseResume: true,
    supportsBackgroundRecovery: true,
    supportsDryRun: true,
    supportsUtf8TextBlobs: true,
    supportsBase64Blobs: true,
    supportsDirectStreamingBlobApi: false,
    singleFileHardLimitBytes: 100 * 1024 * 1024,
    recommendedBatchTargetBytes: 100 * 1024 * 1024,
  },
};

export const OCTOKIT_NET_METHOD_DESCRIPTOR: UploadMethodDescriptor = {
  id: OCTOKIT_NET_UPLOAD_METHOD_ID,
  displayName: 'GitHub Batch Upload (Octokit.NET)',
  shortLabel: 'Octokit.NET Batch',
  description:
    'Provider terisolasi berpola Octokit.NET Git Database API (Blobs, Trees, Commits, Refs) dengan staging bertahap, pemeriksaan konflik branch, dan evaluasi Git LFS.',
  runtimeNote:
    'Catatan teknis: GitHub Create Git Blob menerima konten string UTF-8 atau Base64 (bukan streaming binary blob mentah). Di Android/Web, runtime tetap memakai Kotlin OkHttp/SAF & TypeScript (tanpa rewrite framework), dengan modul referensi C#/.NET 8 Octokit.NET terpisah di /dotnet-octokit-provider.',
  isDefault: false,
  capabilities: {
    supportsMultiFile: true,
    supportsFolderHierarchy: true,
    supportsPauseResume: true,
    supportsBackgroundRecovery: true,
    supportsDryRun: true,
    supportsUtf8TextBlobs: true,
    supportsBase64Blobs: true,
    supportsDirectStreamingBlobApi: false,
    singleFileHardLimitBytes: 100 * 1024 * 1024,
    recommendedBatchTargetBytes: 100 * 1024 * 1024,
  },
};

export class UploadMethodResolver {
  private readonly providers = new Map<UploadMethodId, IGitHubUploadProvider>();
  private readonly descriptors: Map<UploadMethodId, UploadMethodDescriptor>;

  constructor() {
    this.descriptors = new Map<UploadMethodId, UploadMethodDescriptor>([
      [DEFAULT_UPLOAD_METHOD_ID, LEGACY_METHOD_DESCRIPTOR],
      [OCTOKIT_NET_UPLOAD_METHOD_ID, OCTOKIT_NET_METHOD_DESCRIPTOR],
    ]);
  }

  registerProvider(provider: IGitHubUploadProvider): void {
    this.providers.set(provider.descriptor.id, provider);
    this.descriptors.set(provider.descriptor.id, provider.descriptor);
  }

  getProvider(methodId: UploadMethodId): IGitHubUploadProvider | undefined {
    return this.providers.get(methodId);
  }

  getDescriptor(methodId: UploadMethodId): UploadMethodDescriptor {
    return (
      this.descriptors.get(methodId) ?? LEGACY_METHOD_DESCRIPTOR
    );
  }

  listDescriptors(): UploadMethodDescriptor[] {
    return [
      this.getDescriptor(DEFAULT_UPLOAD_METHOD_ID),
      this.getDescriptor(OCTOKIT_NET_UPLOAD_METHOD_ID),
    ];
  }

  normalizeMethodId(raw: string | null | undefined): UploadMethodId {
    if (raw === OCTOKIT_NET_UPLOAD_METHOD_ID) {
      return OCTOKIT_NET_UPLOAD_METHOD_ID;
    }
    return DEFAULT_UPLOAD_METHOD_ID;
  }

  isAdditionalProvider(methodId: UploadMethodId): boolean {
    return methodId !== DEFAULT_UPLOAD_METHOD_ID;
  }

  loadSelectedMethod(): UploadMethodId {
    try {
      if (typeof localStorage === 'undefined') {
        return DEFAULT_UPLOAD_METHOD_ID;
      }
      return this.normalizeMethodId(
        localStorage.getItem(UPLOAD_METHOD_STORAGE_KEY)
      );
    } catch {
      return DEFAULT_UPLOAD_METHOD_ID;
    }
  }

  saveSelectedMethod(methodId: UploadMethodId): UploadMethodId {
    const normalized = this.normalizeMethodId(methodId);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(UPLOAD_METHOD_STORAGE_KEY, normalized);
      }
    } catch {
      // Ignore storage restriction
    }
    return normalized;
  }
}

export const uploadMethodResolver = new UploadMethodResolver();
