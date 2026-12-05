import { open } from "@tauri-apps/plugin-dialog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Archive,
  ArchiveRestore,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  EyeOff,
  FolderKanban,
  FolderOpen,
  GitBranch,
  Layers,
  Plus,
  ShieldCheck,
  RefreshCw,
  LayoutGrid,
} from "lucide-react";
import { useDeferredValue, useMemo, useState, useEffect, useRef } from "react";
import type { InputHTMLAttributes } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Button } from "../components/ui/Button";
import { FastFindSearch, type FastFindPreviewItem } from "../components/ui/FastFindSearch";
import { Panel } from "../components/ui/Panel";
import { PageHeader } from "../components/ui/PageHeader";
import { Select } from "../components/ui/Select";
import { ProjectCard } from "../components/ui/ProjectCard";
import { ProjectFormPanel } from "../components/ui/ProjectFormPanel";
import { DonutChart, CategoryLegend } from "../components/ui/DonutChart";
import { RepositoriesTable } from "../components/ui/RepositoriesTable";
import { ContributorsList } from "../components/ui/ContributorsList";
import { Pagination } from "../components/ui/Pagination";
import { useSpeech } from "../components/ui/SpeechProvider";
import { useToast } from "../components/ui/ToastProvider";
import { useEscapeKey } from "../hooks/useEscapeKey";
import {
  archiveProject,
  createProject,
  listProjects,
  restoreProject,
  updateProject,
  getProjectStats,
  getCategoryDistribution,
  getRecentCommits,
  getTopContributors,
} from "../lib/api/projects";
import {
  archiveWorkspace,
  createWorkspace,
  ignoreWorkspaceRepository,
  importWorkspaceRepositories,
  listWorkspaces,
  restoreWorkspace,
  scanWorkspace,
  unignoreWorkspaceRepository,
  updateWorkspace,
} from "../lib/api/workspaces";
import { syncAnnouncement, syncStartedAnnouncement } from "../lib/announcements";
import { isRepositorySyncInProgressError, useRepositorySync } from "../features/repositorySync/RepositorySyncProvider";
import type {
  CreateProjectInput,
  Project,
  ProjectStats,
} from "../types/project";
import type { WorkspaceRepoDiscovery } from "../types/workspace";

type ProjectsLocationState = { openWorkspaceScan?: boolean } | null;

const ITEMS_PER_PAGE = 6;

export function ProjectsPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const speech = useSpeech();
  const repositorySync = useRepositorySync();
  const location = useLocation();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [viewMode, setViewMode] = useState<"workspaces" | "projects">("workspaces");
  const [statusFilter, setStatusFilter] = useState<"active" | "archived" | "all">("active");
  const [sourceFilter, setSourceFilter] = useState<"all" | "workspace" | "personal">("all");
  const [classificationFilter, setClassificationFilter] = useState<"all" | "work" | "personal" | "unclassified">("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<"recentlyUpdated" | "name" | "commits">("recentlyUpdated");
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [recentCommitLimit, setRecentCommitLimit] = useState(5);
  const [isWorkspaceFormOpen, setIsWorkspaceFormOpen] = useState(false);
  const [workspaceName, setWorkspaceName] = useState("");
  const [workspaceRootPath, setWorkspaceRootPath] = useState("");
  const [workspaceClassification, setWorkspaceClassification] =
    useState<"work" | "personal" | "unclassified">("unclassified");
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string | null>(null);
  const [workspaceStatusFilter, setWorkspaceStatusFilter] = useState<"active" | "archived" | "all">("active");
  const [workspaceDiscoveries, setWorkspaceDiscoveries] = useState<WorkspaceRepoDiscovery[]>([]);
  const [selectedRepoPaths, setSelectedRepoPaths] = useState<Set<string>>(new Set());

  const projectFormRef = useRef<HTMLDivElement>(null);
  const workspacePanelRef = useRef<HTMLDivElement>(null);
  const repositorySearchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isFormOpen && projectFormRef.current) {
      setTimeout(() => {
        projectFormRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 100);
    }
  }, [isFormOpen]);

  useEscapeKey(() => {
    if (isFormOpen) {
      closeForm();
    } else if (isWorkspaceFormOpen) {
      setIsWorkspaceFormOpen(false);
    }
  }, isFormOpen || isWorkspaceFormOpen);

  useEffect(() => {
    function handleRepositorySearchShortcut(event: KeyboardEvent) {
      if (viewMode !== "projects") {
        return;
      }
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "f") {
        return;
      }

      const target = event.target as HTMLElement | null;
      const isTextField =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target?.isContentEditable;

      if (isTextField) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      repositorySearchRef.current?.focus();
    }

    window.addEventListener("keydown", handleRepositorySearchShortcut, true);
    return () => window.removeEventListener("keydown", handleRepositorySearchShortcut, true);
  }, [viewMode]);

  const projectsQuery = useQuery({
    queryKey: ["projects"],
    queryFn: listProjects,
    refetchInterval: 60_000,
  });

  const statsQuery = useQuery({
    queryKey: ["projectStats"],
    queryFn: getProjectStats,
    refetchInterval: 60_000,
  });

  const categoryQuery = useQuery({
    queryKey: ["categoryDistribution"],
    queryFn: getCategoryDistribution,
  });

  const recentCommitsQuery = useQuery({
    queryKey: ["recentCommits", recentCommitLimit],
    queryFn: () => getRecentCommits(recentCommitLimit),
    refetchInterval: 60_000,
  });

  const contributorsQuery = useQuery({
    queryKey: ["topContributors"],
    queryFn: () => getTopContributors(4),
  });

  const workspacesQuery = useQuery({
    queryKey: ["workspaces"],
    queryFn: listWorkspaces,
  });

  async function handleProjectSync(projectId: string) {
    const project = projects.find((item) => item.id === projectId);
    speech.announce(syncStartedAnnouncement(project ? `${project.name} activity` : "repository activity"), {
      category: "sync",
    });
    try {
      const result = await repositorySync.syncRepositories(
        {
          from: null,
          to: null,
          authorEmail: null,
          projectIds: [projectId],
        },
        {
          scope: "project",
          onAlreadyRunning: () => toast.info("Sync already running", "Repository activity is still being refreshed."),
        },
      );
      await queryClient.invalidateQueries({ queryKey: ["activity"] });
      await queryClient.invalidateQueries({ queryKey: ["projectStats"] });
      await queryClient.invalidateQueries({ queryKey: ["recentCommits"] });
      await queryClient.invalidateQueries({ queryKey: ["topContributors"] });
      toast.success(
        "Repository sync complete",
        `Added ${result.newCommits} commits and updated ${result.updatedCommits}.`,
      );
      speech.announce(syncAnnouncement(result), { category: "sync" });
    } catch (error) {
      if (isRepositorySyncInProgressError(error)) return;
      toast.error("Repository sync failed", toMessage(error));
    }
  }

  async function handleWorkspaceSync(workspaceId: string) {
    const projectIds = projects
        .filter((project) => project.status === "active" && project.workspaceId === workspaceId && project.repoPath)
        .map((project) => project.id);
    const workspace = workspacesQuery.data?.find((item) => item.id === workspaceId);
    speech.announce(syncStartedAnnouncement(workspace ? `${workspace.name} workspace activity` : "workspace activity"), {
      category: "sync",
    });
    try {
      const result = await repositorySync.syncRepositories(
        {
          from: null,
          to: null,
          authorEmail: null,
          projectIds,
        },
        {
          scope: "workspace",
          onAlreadyRunning: () => toast.info("Sync already running", "Repository activity is still being refreshed."),
        },
      );
      await invalidateProjectViews(queryClient);
      toast.success(
        "Workspace sync complete",
        `Scanned ${result.scannedProjects} imported repos. Added ${result.newCommits} commits and updated ${result.updatedCommits}.`,
      );
      speech.announce(syncAnnouncement(result), { category: "sync" });
    } catch (error) {
      if (isRepositorySyncInProgressError(error)) return;
      toast.error("Workspace sync failed", toMessage(error));
    }
  }

  const saveMutation = useMutation({
    mutationFn: async (input: CreateProjectInput) => {
      if (editingProject) {
        return updateProject(editingProject.id, input);
      }

      return createProject(input);
    },
    onSuccess: async (project) => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      await queryClient.invalidateQueries({ queryKey: ["projectStats"] });
      await queryClient.invalidateQueries({ queryKey: ["categoryDistribution"] });
      toast.success(
        editingProject ? "Repository updated" : "Repository added",
        `${project.name} is saved.`,
      );
      closeForm();

      if (project.repoPath && project.status === "active") {
        void handleProjectSync(project.id);
      }
    },
  });

  const archiveMutation = useMutation({
    mutationFn: archiveProject,
    onSuccess: (project) => {
      queryClient.invalidateQueries({ queryKey: ["projects"] });
      queryClient.invalidateQueries({ queryKey: ["projectStats"] });
      queryClient.invalidateQueries({ queryKey: ["categoryDistribution"] });
      toast.success("Repository archived", `${project.name} is hidden from active workflows.`);
    },
    onError: (error) => {
      toast.error("Archive failed", toMessage(error));
    },
  });

  const restoreProjectMutation = useMutation({
    mutationFn: (project: Project) => restoreProject(project.id),
    onSuccess: async (project) => {
      await invalidateProjectViews(queryClient);
      toast.success("Repository restored", `${project.name} is visible in active workflows again.`);
    },
    onError: (error) => {
      toast.error("Restore failed", toMessage(error));
    },
  });

  const createWorkspaceMutation = useMutation({
    mutationFn: () =>
      createWorkspace({
        name: workspaceName,
        rootPath: workspaceRootPath,
        classification: workspaceClassification,
      }),
    onSuccess: async (workspace) => {
      await queryClient.invalidateQueries({ queryKey: ["workspaces"] });
      setSelectedWorkspaceId(workspace.id);
      setIsWorkspaceFormOpen(false);
      toast.success("Workspace created", `${workspace.name} is ready to scan.`);
      scanWorkspaceMutation.mutate(workspace.id);
    },
    onError: (error) => {
      toast.error("Workspace failed", toMessage(error));
    },
  });

  const scanWorkspaceMutation = useMutation({
    mutationFn: scanWorkspace,
    onSuccess: async (discoveries) => {
      await queryClient.invalidateQueries({ queryKey: ["workspaces"] });
      setWorkspaceDiscoveries(discoveries);
      setSelectedRepoPaths(
        new Set(
          discoveries
            .filter((repo) => repo.status === "new" || repo.status === "archived")
            .map((repo) => repo.repoPath),
        ),
      );
      toast.success(
        "Workspace scanned",
        `${discoveries.filter((repo) => repo.status === "new").length} new repos and ${
          discoveries.filter((repo) => repo.status === "archived").length
        } archived matches need review.`,
      );
    },
    onError: (error) => {
      toast.error("Scan failed", toMessage(error));
    },
  });

  const importWorkspaceMutation = useMutation({
    mutationFn: () => {
      if (!selectedWorkspaceId) {
        throw new Error("Choose a workspace first.");
      }
      const repositories = workspaceDiscoveries
        .filter(
          (repo) =>
            selectedRepoPaths.has(repo.repoPath) &&
            (repo.status === "new" || repo.status === "archived"),
        )
        .map((repo) => ({
          repoPath: repo.repoPath,
          name: repo.suggestedName,
          projectType: "Workspace",
          githubUrl: repo.githubUrl,
          githubAccountId: repo.githubAccountId,
        }));

      return importWorkspaceRepositories({
        workspaceId: selectedWorkspaceId,
        repositories,
      });
    },
    onSuccess: async (importedProjects) => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      await queryClient.invalidateQueries({ queryKey: ["workspaces"] });
      await invalidateProjectViews(queryClient);
      toast.success("Repositories imported", `${importedProjects.length} repositories are now tracked or restored.`);
      if (selectedWorkspaceId) {
        scanWorkspaceMutation.mutate(selectedWorkspaceId);
      }
    },
    onError: (error) => {
      toast.error("Import failed", toMessage(error));
    },
  });

  const ignoreWorkspaceMutation = useMutation({
    mutationFn: (repoPath: string) => {
      if (!selectedWorkspaceId) {
        throw new Error("Choose a workspace first.");
      }
      return ignoreWorkspaceRepository({ workspaceId: selectedWorkspaceId, repoPath });
    },
    onSuccess: () => {
      toast.success("Repository ignored", "It will stay hidden from future workspace scans.");
      if (selectedWorkspaceId) scanWorkspaceMutation.mutate(selectedWorkspaceId);
    },
    onError: (error) => toast.error("Ignore failed", toMessage(error)),
  });

  const unignoreWorkspaceMutation = useMutation({
    mutationFn: (repoPath: string) => {
      if (!selectedWorkspaceId) {
        throw new Error("Choose a workspace first.");
      }
      return unignoreWorkspaceRepository({ workspaceId: selectedWorkspaceId, repoPath });
    },
    onSuccess: () => {
      toast.success("Repository restored", "It will appear in workspace review again.");
      if (selectedWorkspaceId) scanWorkspaceMutation.mutate(selectedWorkspaceId);
    },
    onError: (error) => toast.error("Restore failed", toMessage(error)),
  });

  const archiveWorkspaceMutation = useMutation({
    mutationFn: archiveWorkspace,
    onSuccess: async (workspace) => {
      await queryClient.invalidateQueries({ queryKey: ["workspaces"] });
      toast.success("Workspace archived", `${workspace.name} will no longer scan. Select "Archived Workspaces" to restore it.`);
      // The workspace list defaults to active only. Keep the archived row on screen so
      // "Restore Workspace" stays reachable instead of the panel silently falling back
      // to a different workspace.
      if (workspaceStatusFilter === "active") {
        setWorkspaceStatusFilter("archived");
      }
      setSelectedWorkspaceId(workspace.id);
      setWorkspaceDiscoveries([]);
      setSelectedRepoPaths(new Set());
    },
    onError: (error) => toast.error("Archive workspace failed", toMessage(error)),
  });

  const restoreWorkspaceMutation = useMutation({
    mutationFn: restoreWorkspace,
    onSuccess: async (workspace) => {
      await queryClient.invalidateQueries({ queryKey: ["workspaces"] });
      toast.success(
        "Workspace restored",
        `${workspace.name} is active again. Its repositories keep their own status.`,
      );
      // Mirror the archive behavior: drop back to the active list so the workspace
      // does not disappear from view right after being restored.
      if (workspaceStatusFilter === "archived") {
        setWorkspaceStatusFilter("active");
      }
      setSelectedWorkspaceId(workspace.id);
      setWorkspaceDiscoveries([]);
      setSelectedRepoPaths(new Set());
    },
    onError: (error) => toast.error("Restore workspace failed", toMessage(error)),
  });

  const updateWorkspaceMutation = useMutation({
    mutationFn: ({
      id,
      classification,
    }: {
      id: string;
      classification: "work" | "personal" | "unclassified";
    }) => updateWorkspace(id, { classification }),
    onSuccess: async (workspace) => {
      await queryClient.invalidateQueries({ queryKey: ["workspaces"] });
      toast.success("Workspace updated", `${workspace.name} classification is saved.`);
    },
    onError: (error) => toast.error("Workspace update failed", toMessage(error)),
  });

  const projects = projectsQuery.data ?? [];
  const statsMap = useMemo(() => {
    const map = new Map<string, ProjectStats>();
    statsQuery.data?.forEach((s) => map.set(s.projectId, s));
    return map;
  }, [statsQuery.data]);

  const categories = categoryQuery.data ?? [];
  const workspaces = workspacesQuery.data ?? [];
  const workspaceNameById = useMemo(
    () => new Map(workspaces.map((workspace) => [workspace.id, workspace.name])),
    [workspaces],
  );
  const totalProjects = projects.filter((p) => p.status === "active").length;
  const repositorySearchIndex = useMemo(
    () =>
      projects.map((project) => ({
        project,
        haystack: buildRepositorySearchText(
          project,
          project.workspaceId ? workspaceNameById.get(project.workspaceId) : null,
        ),
      })),
    [projects, workspaceNameById],
  );
  const repositorySearchTokens = useMemo(
    () =>
      normalizeRepositorySearchText(deferredSearch)
        .split(" ")
        .filter(Boolean),
    [deferredSearch],
  );
  const searchMatchedProjects = useMemo(() => {
    if (!repositorySearchTokens.length) {
      return projects;
    }

    return repositorySearchIndex
      .filter((entry) =>
        repositorySearchTokens.every((token) => entry.haystack.includes(token)),
      )
      .map((entry) => entry.project);
  }, [projects, repositorySearchIndex, repositorySearchTokens]);
  const searchMatchedProjectIds = useMemo(
    () => new Set(searchMatchedProjects.map((project) => project.id)),
    [searchMatchedProjects],
  );

  const filteredProjects = useMemo(() => {
    return projects.filter((project) => {
      const matchesStatus = statusFilter === "all" || project.status === statusFilter;
      const matchesCategory =
        categoryFilter === "all" || project.projectType === categoryFilter;
      const matchesClassification =
        classificationFilter === "all" || project.classification === classificationFilter;
      const matchesSource =
        sourceFilter === "all" ||
        (sourceFilter === "workspace" && Boolean(project.workspaceId)) ||
        (sourceFilter === "personal" && !project.workspaceId);
      const matchesWorkspace =
        sourceFilter !== "workspace" ||
        !selectedWorkspaceId ||
        project.workspaceId === selectedWorkspaceId;
      const matchesSearch =
        repositorySearchTokens.length === 0 || searchMatchedProjectIds.has(project.id);

      return matchesStatus && matchesCategory && matchesClassification && matchesSource && matchesWorkspace && matchesSearch;
    });
  }, [
    projects,
    statusFilter,
    categoryFilter,
    classificationFilter,
    sourceFilter,
    selectedWorkspaceId,
    repositorySearchTokens.length,
    searchMatchedProjectIds,
  ]);

  const sortedProjects = useMemo(() => {
    const sorted = [...filteredProjects];
    switch (sortBy) {
      case "name":
        sorted.sort((a, b) => a.name.localeCompare(b.name));
        break;
      case "commits":
        sorted.sort((a, b) => {
          const aCommits = statsMap.get(a.id)?.commitsThisWeek ?? 0;
          const bCommits = statsMap.get(b.id)?.commitsThisWeek ?? 0;
          return bCommits - aCommits;
        });
        break;
      case "recentlyUpdated":
      default:
        sorted.sort(
          (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
        );
        break;
    }
    return sorted;
  }, [filteredProjects, sortBy, statsMap]);

  const totalPages = Math.ceil(sortedProjects.length / ITEMS_PER_PAGE);
  const paginatedProjects = sortedProjects.slice(
    (currentPage - 1) * ITEMS_PER_PAGE,
    currentPage * ITEMS_PER_PAGE,
  );
  const repositorySearchPreviewItems = useMemo<FastFindPreviewItem[]>(
    () =>
      sortedProjects.slice(0, 5).map((project) => ({
        id: project.id,
        title: project.name,
        detail: [
          project.projectType || "Repository",
          classificationLabel(project.classification),
          project.workspaceId ? "Workspace" : "Personal",
          project.repoPath,
        ]
          .filter(Boolean)
          .join(" / "),
        badge: project.status,
        icon: FolderKanban,
        onSelect: () => navigate(`/projects/${project.id}`),
      })),
    [navigate, sortedProjects],
  );

  const activeProjects = projects.filter((project) => project.status === "active");
  const archivedProjects = projects.filter((project) => project.status === "archived");
  const visibleWorkspaces = workspaces.filter(
    (workspace) => workspaceStatusFilter === "all" || workspace.status === workspaceStatusFilter,
  );
  const selectedWorkspace =
    visibleWorkspaces.find((workspace) => workspace.id === selectedWorkspaceId) ??
    visibleWorkspaces[0] ??
    null;
  const workspaceProjects = selectedWorkspace
    ? projects.filter((project) => project.workspaceId === selectedWorkspace.id)
    : [];
  const workspaceActiveProjects = workspaceProjects.filter((project) => project.status === "active");
  const workspaceArchivedProjects = workspaceProjects.filter((project) => project.status === "archived");
  const shouldOpenWorkspaceScan = Boolean((location.state as ProjectsLocationState)?.openWorkspaceScan);

  useEffect(() => {
    if (!shouldOpenWorkspaceScan || workspacesQuery.isLoading) {
      return;
    }

    setViewMode("workspaces");
    setWorkspaceStatusFilter("active");
    window.setTimeout(() => {
      workspacePanelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 100);

    if (selectedWorkspace?.status === "active") {
      scanWorkspaceMutation.mutate(selectedWorkspace.id);
    } else if (workspaces.length === 0) {
      toast.info("Add a workspace", "Create a workspace root to discover untracked repositories.");
      setIsWorkspaceFormOpen(true);
    } else {
      toast.info("Choose an active workspace", "Archived workspaces cannot be scanned.");
    }

    navigate(location.pathname, { replace: true, state: null });
  }, [
    location.pathname,
    navigate,
    selectedWorkspace?.id,
    selectedWorkspace?.status,
    shouldOpenWorkspaceScan,
    toast,
    workspaces.length,
    workspacesQuery.isLoading,
  ]);

  function openCreateForm() {
    setEditingProject(null);
    saveMutation.reset();
    setIsFormOpen(true);
  }

  function openWorkspaceForm() {
    setWorkspaceName("");
    setWorkspaceRootPath("");
    setWorkspaceClassification("unclassified");
    setIsWorkspaceFormOpen(true);
  }

  async function chooseWorkspaceRoot() {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: "Choose a workspace root folder",
      });

      if (typeof selected === "string") {
        setWorkspaceRootPath(selected);
        if (!workspaceName) {
          setWorkspaceName(selected.split(/[\\/]/).filter(Boolean).pop() ?? "Workspace");
        }
      }
    } catch (error) {
      toast.error("Folder picker failed", toMessage(error));
    }
  }

  function toggleDiscovery(repoPath: string) {
    setSelectedRepoPaths((current) => {
      const next = new Set(current);
      if (next.has(repoPath)) {
        next.delete(repoPath);
      } else {
        next.add(repoPath);
      }
      return next;
    });
  }

  function openEditForm(project: Project) {
    setEditingProject(project);
    saveMutation.reset();
    setIsFormOpen(true);
  }

  function closeForm() {
    setIsFormOpen(false);
    setEditingProject(null);
    saveMutation.reset();
  }

  function handlePageChange(page: number) {
    setCurrentPage(page);
  }

  function showArchivedProjects() {
    setSearch("");
    setStatusFilter("archived");
    setCategoryFilter("all");
    setCurrentPage(1);
  }

  function showAllRepositories() {
    setRecentCommitLimit((current) => (current === 5 ? 50 : 5));
  }

  function goToProjectDetails(projectId: string) {
    navigate(`/projects/${projectId}`);
  }

  function resetRepositoryFilters() {
    setSearch("");
    setStatusFilter("active");
    setSourceFilter("all");
    setSelectedWorkspaceId(null);
    setCategoryFilter("all");
    setClassificationFilter("all");
    setSortBy("recentlyUpdated");
    setCurrentPage(1);
  }

  return (
    <div className="space-y-4">
      <PageHeader
        icon={ShieldCheck}
        eyebrow="Repository Management"
        title="Repositories"
        description="Manage tracked repositories and the workspaces they come from."
        meta={
            <div className="hidden items-center gap-4 rounded-xl border border-white/8 bg-slate-950/45 px-4 py-3 shadow-2xl shadow-blue-950/20 backdrop-blur-xl lg:flex">
              <div className="text-right">
                <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-slate-500">
                  Active Repos
                </p>
                <p className="mt-1 text-2xl font-semibold text-white">
                  {totalProjects}
                </p>
              </div>
            </div>
        }
        actions={
          <>
            <Button variant="primary" onClick={openCreateForm}>
              <Plus className="h-4 w-4" />
              Add Repository
            </Button>
            <Button variant="secondary" onClick={openWorkspaceForm}>
              <Layers className="h-4 w-4" />
              Add Workspace
            </Button>
          </>
        }
      />

      <div
        ref={projectFormRef}
        className={`transition-all duration-300 ease-out overflow-hidden ${
          isFormOpen
            ? "max-h-[1200px] opacity-100 translate-y-0"
            : "max-h-0 opacity-0 -translate-y-4 pointer-events-none"
        }`}
      >
        <ProjectFormPanel
          mode={editingProject ? "edit" : "create"}
          project={editingProject ?? undefined}
          isSaving={saveMutation.isPending}
          error={saveMutation.error}
          onSubmit={(input) => saveMutation.mutate(input)}
          onCancel={closeForm}
        />
      </div>

      <Panel className="flex flex-wrap items-center justify-between gap-3 p-2">
        <div className="flex rounded-2xl border border-white/8 bg-slate-950/55 p-1">
          <button
            type="button"
            onClick={() => setViewMode("workspaces")}
            className={`rounded-xl px-4 py-2 text-sm font-semibold transition ${
              viewMode === "workspaces"
                ? "bg-blue-500 text-white shadow-lg shadow-blue-500/20"
                : "text-slate-400 hover:bg-white/5 hover:text-slate-200"
            }`}
          >
            Workspaces
          </button>
          <button
            type="button"
            onClick={() => setViewMode("projects")}
            className={`rounded-xl px-4 py-2 text-sm font-semibold transition ${
              viewMode === "projects"
                ? "bg-blue-500 text-white shadow-lg shadow-blue-500/20"
                : "text-slate-400 hover:bg-white/5 hover:text-slate-200"
            }`}
          >
            Repositories
          </button>
        </div>
        <p className="text-xs text-slate-500">
          {viewMode === "workspaces"
            ? "Pick a workspace to scan, review, import, restore, and sync its repositories."
            : "Browse individual repositories across personal and workspace sources."}
        </p>
      </Panel>

      {viewMode === "workspaces" ? (
        <div ref={workspacePanelRef} className="grid gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
          <Panel className="p-0">
            <div className="border-b border-white/8 px-4 py-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-white">Workspaces</h2>
                  <p className="mt-1 text-xs leading-5 text-slate-400">
                    Select a root folder, then review discovered Git repositories before import.
                  </p>
                </div>
                <Button variant="ghost" onClick={openWorkspaceForm}>
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
            </div>

            <div className="space-y-3 p-4">
              {isWorkspaceFormOpen ? (
                <div className="space-y-3 rounded-xl border border-blue-300/15 bg-blue-500/5 p-3">
                  <TextField
                    label="Workspace Name"
                    placeholder="Documents Repos"
                    value={workspaceName}
                    onChange={(event) => setWorkspaceName(event.currentTarget.value)}
                  />
                  <TextField
                    label="Root Folder"
                    placeholder="C:\\Users\\Sparc\\Documents\\projects"
                    value={workspaceRootPath}
                    onChange={(event) => setWorkspaceRootPath(event.currentTarget.value)}
                  />
                  <label className="grid gap-2 text-xs font-semibold text-slate-300">
                    Classification
                    <FilterSelect
                      value={workspaceClassification}
                      onChange={(value) =>
                        setWorkspaceClassification(value as typeof workspaceClassification)
                      }
                      options={classificationOptions}
                    />
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <Button type="button" variant="secondary" onClick={chooseWorkspaceRoot}>
                      <FolderOpen className="h-4 w-4" />
                      Choose
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      onClick={() => createWorkspaceMutation.mutate()}
                      disabled={createWorkspaceMutation.isPending}
                    >
                      {createWorkspaceMutation.isPending ? "Saving..." : "Create"}
                    </Button>
                  </div>
                </div>
              ) : null}

              <FilterSelect
                value={workspaceStatusFilter}
                onChange={(v) => {
                  setWorkspaceStatusFilter(v as typeof workspaceStatusFilter);
                  setSelectedWorkspaceId(null);
                  setWorkspaceDiscoveries([]);
                  setSelectedRepoPaths(new Set());
                }}
                options={[
                  { value: "active", label: "Active Workspaces" },
                  { value: "archived", label: "Archived Workspaces" },
                  { value: "all", label: "All Workspaces" },
                ]}
              />

              {workspacesQuery.isLoading ? (
                <div className="flex h-24 items-center justify-center">
                  <RefreshCw className="h-5 w-5 animate-spin text-slate-500" />
                </div>
              ) : visibleWorkspaces.length === 0 ? (
                <div className="rounded-xl border border-dashed border-white/10 bg-white/[0.025] p-4 text-xs leading-5 text-slate-500">
                  {workspaces.length === 0
                    ? "Add a workspace to review and import repositories from a multi-repo root folder."
                    : "No workspaces match this status filter."}
                </div>
              ) : (
                <div className="space-y-2">
                  {visibleWorkspaces.map((workspace) => {
                    const linkedProjects = projects.filter((project) => project.workspaceId === workspace.id);
                    const linkedActive = linkedProjects.filter((project) => project.status === "active").length;
                    const linkedArchived = linkedProjects.filter((project) => project.status === "archived").length;

                    return (
                      <button
                        key={workspace.id}
                        type="button"
                        onClick={() => {
                          setSelectedWorkspaceId(workspace.id);
                          setWorkspaceDiscoveries([]);
                          setSelectedRepoPaths(new Set());
                        }}
                        className={`w-full rounded-xl border px-3 py-3 text-left transition ${
                          selectedWorkspace?.id === workspace.id
                            ? "border-blue-300/30 bg-blue-500/10"
                            : "border-white/8 bg-slate-950/35 hover:bg-white/5"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-slate-100">
                            {workspace.name}
                          </span>
                          <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] text-slate-400">
                            {workspace.status}
                          </span>
                          <span className="rounded-md border border-white/10 bg-slate-500/10 px-2 py-0.5 text-[10px] font-semibold text-slate-300">
                            {classificationLabel(workspace.classification)}
                          </span>
                        </div>
                        <p className="mt-1 truncate text-[11px] text-slate-500">
                          {workspace.rootPath}
                        </p>
                        <div className="mt-3 grid grid-cols-3 gap-2 text-center text-[11px]">
                          <div className="rounded-lg border border-white/8 bg-slate-950/45 px-2 py-2">
                            <p className="font-semibold text-white">{linkedProjects.length}</p>
                            <p className="text-slate-500">Repos</p>
                          </div>
                          <div className="rounded-lg border border-emerald-300/15 bg-emerald-500/5 px-2 py-2">
                            <p className="font-semibold text-emerald-200">{linkedActive}</p>
                            <p className="text-slate-500">Active</p>
                          </div>
                          <div className="rounded-lg border border-orange-300/15 bg-orange-500/5 px-2 py-2">
                            <p className="font-semibold text-orange-200">{linkedArchived}</p>
                            <p className="text-slate-500">Archived</p>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </Panel>

          <Panel className="p-0">
            {selectedWorkspace ? (
              <>
                <div className="border-b border-white/8 px-5 py-4">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="mb-2 inline-flex rounded-full border border-cyan-300/15 bg-cyan-300/10 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-cyan-200">
                        Workspace Registry
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-xl font-semibold text-white">{selectedWorkspace.name}</h2>
                        <span className="rounded-md border border-white/10 bg-slate-500/10 px-2 py-0.5 text-[10px] font-semibold text-slate-300">
                          {classificationLabel(selectedWorkspace.classification)}
                        </span>
                      </div>
                      <p className="mt-1 max-w-3xl break-all text-xs leading-5 text-slate-400">
                        {selectedWorkspace.rootPath}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="secondary"
                        onClick={() => scanWorkspaceMutation.mutate(selectedWorkspace.id)}
                        disabled={scanWorkspaceMutation.isPending || selectedWorkspace.status === "archived"}
                      >
                        <RefreshCw className={`h-4 w-4 ${scanWorkspaceMutation.isPending ? "animate-spin" : ""}`} />
                        Scan Workspace
                      </Button>
                      <Button
                        variant="secondary"
                        onClick={() => void handleWorkspaceSync(selectedWorkspace.id)}
                        disabled={
                          repositorySync.isSyncing ||
                          workspaceActiveProjects.length === 0 ||
                          selectedWorkspace.status === "archived"
                        }
                      >
                        <RefreshCw className={`h-4 w-4 ${repositorySync.isSyncing ? "animate-spin" : ""}`} />
                        {repositorySync.isSyncing ? "Syncing..." : "Sync Active Repos"}
                      </Button>
                    </div>
                  </div>
                </div>

                <div className="space-y-4 p-5">
                  {selectedWorkspace.status === "archived" ? (
                    <div className="rounded-xl border border-orange-300/20 bg-orange-500/10 p-3 text-xs leading-5 text-orange-100">
                      This workspace is archived. Its imported repositories keep their own status, but workspace scan and sync are paused.
                    </div>
                  ) : null}

                  <div className="grid gap-3 md:grid-cols-3">
                    <WorkspaceMetric label="All Repositories" value={workspaceProjects.length} />
                    <WorkspaceMetric label="Active" value={workspaceActiveProjects.length} tone="success" />
                    <WorkspaceMetric label="Archived" value={workspaceArchivedProjects.length} tone="warning" />
                  </div>

                  <section className="rounded-2xl border border-white/8 bg-slate-950/35 p-4">
                    <label className="grid max-w-xs gap-2 text-xs font-semibold text-slate-300">
                      Workspace classification
                      <FilterSelect
                        value={selectedWorkspace.classification}
                        onChange={(value) =>
                          updateWorkspaceMutation.mutate({
                            id: selectedWorkspace.id,
                            classification: value as "work" | "personal" | "unclassified",
                          })
                        }
                        options={classificationOptions}
                      />
                    </label>
                    <p className="mt-2 text-[11px] leading-5 text-slate-500">
                      New imports inherit this value. Existing repository overrides stay unchanged.
                    </p>
                  </section>

                  <section className="rounded-2xl border border-white/8 bg-slate-950/35">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/8 px-4 py-3">
                      <div>
                        <h3 className="text-sm font-semibold text-white">Repositories In This Workspace</h3>
                        <p className="mt-1 text-xs text-slate-500">
                          Active and archived repositories are shown here so imported repos never disappear silently.
                        </p>
                      </div>
                    </div>
                    <div className="divide-y divide-white/8">
                      {workspaceProjects.length === 0 ? (
                        <div className="p-4 text-xs leading-5 text-slate-500">
                          No imported repositories yet. Scan the workspace, select repos, then import them.
                        </div>
                      ) : (
                        workspaceProjects
                          .slice()
                          .sort((a, b) => a.name.localeCompare(b.name))
                          .map((project) => (
                            <div
                              key={project.id}
                              role="button"
                              tabIndex={0}
                              onClick={() => goToProjectDetails(project.id)}
                              onKeyDown={(event) => {
                                if (event.key === "Enter" || event.key === " ") {
                                  event.preventDefault();
                                  goToProjectDetails(project.id);
                                }
                              }}
                              className="group flex cursor-pointer flex-wrap items-center justify-between gap-3 px-4 py-3 outline-none transition-[background-color,box-shadow] duration-150 hover:bg-blue-500/[0.06] focus-visible:bg-blue-500/[0.08] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-300/35"
                              aria-label={`View details for ${project.name}`}
                            >
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <p className="font-semibold text-slate-100 transition-colors group-hover:text-blue-100">
                                    {project.name}
                                  </p>
                                  <span
                                    className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                                      project.status === "active"
                                        ? "border-emerald-300/20 bg-emerald-500/10 text-emerald-200"
                                        : "border-orange-300/20 bg-orange-500/10 text-orange-200"
                                    }`}
                                  >
                                    {project.status}
                                  </span>
                                  {project.workspaceRelativePath ? (
                                    <span className="rounded-md border border-blue-300/15 bg-blue-500/10 px-2 py-0.5 text-[10px] text-blue-200">
                                      {project.workspaceRelativePath}
                                    </span>
                                  ) : null}
                                </div>
                                <p className="mt-1 truncate text-xs text-slate-500">{project.repoPath}</p>
                              </div>
                              <div
                                className="flex items-center gap-2"
                                onClick={(event) => event.stopPropagation()}
                                onKeyDown={(event) => event.stopPropagation()}
                              >
                                <span className="hidden items-center gap-1.5 px-2 text-xs font-semibold text-blue-200/80 transition-colors group-hover:text-blue-100 sm:inline-flex">
                                  View details
                                  <ArrowRight className="h-3.5 w-3.5" />
                                </span>
                                <Button variant="ghost" onClick={() => openEditForm(project)}>
                                  Edit
                                </Button>
                                {project.status === "archived" ? (
                                  <Button
                                    variant="secondary"
                                    onClick={() => restoreProjectMutation.mutate(project)}
                                    disabled={restoreProjectMutation.isPending}
                                  >
                                    Restore
                                  </Button>
                                ) : (
                                  <Button
                                    variant="ghost"
                                    onClick={() => archiveMutation.mutate(project.id)}
                                    disabled={archiveMutation.isPending}
                                  >
                                    <Archive className="h-4 w-4" />
                                    Archive
                                  </Button>
                                )}
                              </div>
                            </div>
                          ))
                      )}
                    </div>
                  </section>

                  <section className="rounded-2xl border border-white/8 bg-slate-950/35 p-4">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-semibold text-white">Scan Review</h3>
                        <p className="mt-1 text-xs text-slate-500">
                          New repos can be imported. Archived matches can be selected and restored.
                        </p>
                      </div>
                      <div className="flex gap-2">
                        <Button
                          variant="primary"
                          onClick={() => importWorkspaceMutation.mutate()}
                          disabled={
                            importWorkspaceMutation.isPending ||
                            selectedWorkspace.status === "archived" ||
                            workspaceDiscoveries.filter(
                              (repo) =>
                                selectedRepoPaths.has(repo.repoPath) &&
                                (repo.status === "new" || repo.status === "archived"),
                            ).length === 0
                          }
                        >
                          <CheckCircle2 className="h-4 w-4" />
                          Import / Restore Selected
                        </Button>
                        {selectedWorkspace.status === "archived" ? (
                          <Button
                            variant="secondary"
                            onClick={() => restoreWorkspaceMutation.mutate(selectedWorkspace.id)}
                            disabled={restoreWorkspaceMutation.isPending}
                          >
                            <ArchiveRestore className="h-4 w-4" />
                            {restoreWorkspaceMutation.isPending ? "Restoring..." : "Restore Workspace"}
                          </Button>
                        ) : (
                          <Button
                            variant="ghost"
                            onClick={() => archiveWorkspaceMutation.mutate(selectedWorkspace.id)}
                            disabled={archiveWorkspaceMutation.isPending}
                          >
                            <Archive className="h-4 w-4" />
                            Archive Workspace
                          </Button>
                        )}
                      </div>
                    </div>

                    {workspaceDiscoveries.length > 0 ? (
                      <WorkspaceDiscoveryList
                        discoveries={workspaceDiscoveries}
                        selectedRepoPaths={selectedRepoPaths}
                        onToggle={toggleDiscovery}
                        onIgnore={(repoPath) => ignoreWorkspaceMutation.mutate(repoPath)}
                        onUnignore={(repoPath) => unignoreWorkspaceMutation.mutate(repoPath)}
                      />
                    ) : (
                      <div className="rounded-xl border border-dashed border-white/10 bg-white/[0.025] p-4 text-xs leading-5 text-slate-500">
                        Scan this workspace to review root, child, and grandchild Git repositories.
                      </div>
                    )}
                  </section>
                </div>
              </>
            ) : (
              <div className="flex min-h-[460px] items-center justify-center p-6 text-center">
                <div>
                  <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-blue-300/20 bg-blue-500/15 text-blue-200">
                    <Layers className="h-5 w-5" />
                  </div>
                  <h2 className="text-base font-semibold text-white">No workspace selected</h2>
                  <p className="mx-auto mt-2 max-w-sm text-xs leading-5 text-slate-400">
                    Add or select a workspace to manage repositories from a multi-repo root folder.
                  </p>
                  <Button variant="primary" className="mt-4" onClick={openWorkspaceForm}>
                    <Plus className="h-4 w-4" />
                    Add Workspace
                  </Button>
                </div>
              </div>
            )}
          </Panel>
        </div>
      ) : (
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          <Panel className="relative overflow-visible p-3">
            <div className="grid gap-3 xl:grid-cols-[minmax(360px,1fr)_auto] xl:items-end">
              <FastFindSearch
                inputRef={repositorySearchRef}
                value={search}
                onChange={(value) => {
                  setSearch(value);
                  setCurrentPage(1);
                }}
                visibleCount={sortedProjects.length}
                totalCount={projects.length}
                isSearching={search.trim().length > 0}
                placeholder="Search repositories, paths, GitHub URLs, categories, or workspace names..."
                chips={[
                  {
                    label: "All",
                    icon: LayoutGrid,
                    active:
                      sourceFilter === "all" &&
                      !selectedWorkspaceId &&
                      categoryFilter === "all" &&
                      classificationFilter === "all" &&
                      sortBy === "recentlyUpdated",
                    onClick: resetRepositoryFilters,
                  },
                  {
                    label: "Repositories",
                    icon: FolderKanban,
                    active: sourceFilter === "all" && !selectedWorkspaceId,
                    onClick: () => {
                      setSourceFilter("all");
                      setSelectedWorkspaceId(null);
                      setCurrentPage(1);
                    },
                  },
                  {
                    label: "Workspaces",
                    icon: Layers,
                    active: sourceFilter === "workspace",
                    onClick: () => {
                      setSourceFilter("workspace");
                      setCurrentPage(1);
                    },
                  },
                  {
                    label: "Branches",
                    icon: GitBranch,
                    active: sortBy === "commits",
                    onClick: () => {
                      setSortBy("commits");
                      setCurrentPage(1);
                    },
                  },
                  {
                    label: "Active",
                    icon: CheckCircle2,
                    active: statusFilter === "active",
                    onClick: () => {
                      setStatusFilter("active");
                      setCurrentPage(1);
                    },
                  },
                ]}
                previewItems={repositorySearchPreviewItems}
                previewTitle="Top repositories"
                emptyMessage={`Nothing matched "${search.trim()}". Try a repository name, path, category, or source.`}
                moreLabel={`Showing ${repositorySearchPreviewItems.length} of ${sortedProjects.length} matching repositories.`}
              />

              <div className="flex flex-wrap items-end gap-2">
              <FilterSelect
                value={statusFilter}
                onChange={(v) => {
                  setStatusFilter(v as typeof statusFilter);
                  setCurrentPage(1);
                }}
                options={[
                  { value: "all", label: "All Status" },
                  { value: "active", label: "Active" },
                  { value: "archived", label: "Archived" },
                ]}
              />

              <FilterSelect
                value={sourceFilter}
                onChange={(v) => {
                  setSourceFilter(v as typeof sourceFilter);
                  if (v !== "workspace") {
                    setSelectedWorkspaceId(null);
                  }
                  setCurrentPage(1);
                }}
                options={[
                  { value: "all", label: "All Sources" },
                  { value: "workspace", label: "Workspace" },
                  { value: "personal", label: "Personal" },
                ]}
              />

              {sourceFilter === "workspace" ? (
                <FilterSelect
                  value={selectedWorkspaceId ?? "all"}
                  onChange={(v) => {
                    setSelectedWorkspaceId(v === "all" ? null : v);
                    setCurrentPage(1);
                  }}
                  options={[
                    { value: "all", label: "All Workspaces" },
                    ...workspaces.map((workspace) => ({
                      value: workspace.id,
                      label: workspace.name,
                    })),
                  ]}
                />
              ) : null}

              <FilterSelect
                value={categoryFilter}
                onChange={(v) => {
                  setCategoryFilter(v);
                  setCurrentPage(1);
                }}
                options={[
                  { value: "all", label: "All Categories" },
                  ...Array.from(
                    new Set(projects.map((p) => p.projectType).filter(Boolean)),
                  ).map((cat) => ({ value: cat!, label: cat! })),
                ]}
              />

              <FilterSelect
                value={classificationFilter}
                onChange={(v) => {
                  setClassificationFilter(v as typeof classificationFilter);
                  setCurrentPage(1);
                }}
                options={[
                  { value: "all", label: "All Classes" },
                  ...classificationOptions,
                ]}
              />

              <FilterSelect
                value={sortBy}
                onChange={(v) => {
                  setSortBy(v as typeof sortBy);
                  setCurrentPage(1);
                }}
                options={[
                  { value: "recentlyUpdated", label: "Recently Updated" },
                  { value: "name", label: "Name" },
                  { value: "commits", label: "Most Commits" },
                ]}
              />

              {(search || statusFilter !== "active" || sourceFilter !== "all" || selectedWorkspaceId || categoryFilter !== "all" || classificationFilter !== "all") && (
                <button
                  onClick={() => {
                    resetRepositoryFilters();
                  }}
                  className="rounded-lg px-3 py-2 text-xs font-medium text-blue-300 transition-colors hover:bg-white/10"
                >
                  Clear
                </button>
              )}
              </div>
            </div>
          </Panel>

          {projectsQuery.isLoading ? (
            <ProjectListSkeleton />
          ) : projectsQuery.isError ? (
            <EmptyProjects
              tone="error"
              title="Repository data is not available"
              message={toMessage(projectsQuery.error)}
              actionLabel="Try Again"
              onAction={() => projectsQuery.refetch()}
            />
          ) : paginatedProjects.length === 0 ? (
            <EmptyProjects
              title={projects.length === 0 ? "No repositories yet" : "No matching repositories"}
              message={
                projects.length === 0
                  ? "Add your first repository to start tracking activity."
                  : "Adjust your filters or search query."
              }
              actionLabel="Add Repository"
              onAction={openCreateForm}
            />
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {paginatedProjects.map((project) => (
                  <ProjectCard
                    key={project.id}
                    project={project}
                    stats={statsMap.get(project.id)}
                    workspaceName={workspaces.find((workspace) => workspace.id === project.workspaceId)?.name}
                    onEdit={() => openEditForm(project)}
                    onArchive={() => archiveMutation.mutate(project.id)}
                    onRestore={() => restoreProjectMutation.mutate(project)}
                    isRestoring={restoreProjectMutation.isPending && restoreProjectMutation.variables?.id === project.id}
                  />
                ))}
              </div>

              <Pagination
                currentPage={currentPage}
                totalPages={totalPages}
                totalItems={sortedProjects.length}
                itemsPerPage={ITEMS_PER_PAGE}
                onPageChange={handlePageChange}
              />
            </>
          )}

          <Panel className="p-0">
            <div className="border-b border-white/8 px-4 py-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-100">
                  Recent Repositories
                </h2>
                <button
                  type="button"
                  onClick={showAllRepositories}
                  className="text-xs font-medium text-blue-300 transition-colors hover:text-blue-200"
                >
                  {recentCommitLimit === 5
                    ? "View all repositories"
                    : "Show fewer repositories"}
                </button>
              </div>
            </div>
            <div className="p-3">
              {recentCommitsQuery.isLoading ? (
                <div className="flex h-32 items-center justify-center">
                  <RefreshCw className="h-5 w-5 animate-spin text-slate-500" />
                </div>
              ) : (
                <RepositoriesTable commits={recentCommitsQuery.data ?? []} />
              )}
            </div>
          </Panel>
        </div>

        <div className="space-y-4">
          <Panel className="p-0">
            <div className="border-b border-white/8 px-4 py-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-white">Workspaces</h2>
                  <p className="mt-1 text-xs text-slate-400">
                    Scan a root folder two levels deep and import child repositories.
                  </p>
                </div>
                <Button variant="ghost" onClick={openWorkspaceForm}>
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
            </div>

            <div className="space-y-3 p-4">
              {isWorkspaceFormOpen ? (
                <div className="space-y-3 rounded-xl border border-blue-300/15 bg-blue-500/5 p-3">
                  <TextField
                    label="Workspace Name"
                    placeholder="Documents Repos"
                    value={workspaceName}
                    onChange={(event) => setWorkspaceName(event.currentTarget.value)}
                  />
                  <TextField
                    label="Root Folder"
                    placeholder="C:\\Users\\Sparc\\Documents\\projects"
                    value={workspaceRootPath}
                    onChange={(event) => setWorkspaceRootPath(event.currentTarget.value)}
                  />
                  <label className="grid gap-2 text-xs font-semibold text-slate-300">
                    Classification
                    <FilterSelect
                      value={workspaceClassification}
                      onChange={(value) =>
                        setWorkspaceClassification(value as typeof workspaceClassification)
                      }
                      options={classificationOptions}
                    />
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <Button type="button" variant="secondary" onClick={chooseWorkspaceRoot}>
                      <FolderOpen className="h-4 w-4" />
                      Choose
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      onClick={() => createWorkspaceMutation.mutate()}
                      disabled={createWorkspaceMutation.isPending}
                    >
                      {createWorkspaceMutation.isPending ? "Saving..." : "Create"}
                    </Button>
                  </div>
                </div>
              ) : null}

              <FilterSelect
                value={workspaceStatusFilter}
                onChange={(v) => {
                  setWorkspaceStatusFilter(v as typeof workspaceStatusFilter);
                  setSelectedWorkspaceId(null);
                  setWorkspaceDiscoveries([]);
                  setSelectedRepoPaths(new Set());
                }}
                options={[
                  { value: "active", label: "Active Workspaces" },
                  { value: "archived", label: "Archived Workspaces" },
                  { value: "all", label: "All Workspaces" },
                ]}
              />

              {workspacesQuery.isLoading ? (
                <div className="flex h-24 items-center justify-center">
                  <RefreshCw className="h-5 w-5 animate-spin text-slate-500" />
                </div>
              ) : visibleWorkspaces.length === 0 ? (
                <div className="rounded-xl border border-dashed border-white/10 bg-white/[0.025] p-4 text-xs leading-5 text-slate-500">
                  {workspaces.length === 0
                    ? "Add a workspace to review and import repositories from a multi-repo root folder."
                    : "No workspaces match this status filter."}
                </div>
              ) : (
                <div className="space-y-2">
                  {visibleWorkspaces.map((workspace) => (
                    <button
                      key={workspace.id}
                      type="button"
                      onClick={() => {
                        setSelectedWorkspaceId(workspace.id);
                        setSourceFilter("workspace");
                        setCurrentPage(1);
                        scanWorkspaceMutation.mutate(workspace.id);
                      }}
                      className={`w-full rounded-xl border px-3 py-2 text-left transition ${
                        selectedWorkspace?.id === workspace.id
                          ? "border-blue-300/30 bg-blue-500/10"
                          : "border-white/8 bg-slate-950/35 hover:bg-white/5"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-100">
                          {workspace.name}
                        </span>
                        <span className="text-[10px] text-slate-500">
                          {workspace.status} · {projects.filter((project) => project.workspaceId === workspace.id).length} repos
                        </span>
                      </div>
                      <p className="mt-1 truncate text-[11px] text-slate-500">
                        {workspace.rootPath}
                      </p>
                    </button>
                  ))}
                </div>
              )}

              {selectedWorkspace ? (
                <div className="space-y-2 rounded-xl border border-white/8 bg-slate-950/35 p-3">
                  {selectedWorkspace.status === "archived" ? (
                    <div className="rounded-xl border border-orange-300/20 bg-orange-500/10 p-3 text-xs leading-5 text-orange-100">
                      This workspace is archived. Its imported repositories remain available according to their own status, but scanning and workspace sync are paused.
                    </div>
                  ) : null}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-white">
                        {selectedWorkspace.name}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {workspaceActiveProjects.length} active of {workspaceProjects.length} imported repos
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        variant="secondary"
                        onClick={() => scanWorkspaceMutation.mutate(selectedWorkspace.id)}
                        disabled={scanWorkspaceMutation.isPending || selectedWorkspace.status === "archived"}
                      >
                        <RefreshCw className={`h-4 w-4 ${scanWorkspaceMutation.isPending ? "animate-spin" : ""}`} />
                        Scan
                      </Button>
                      <Button
                        variant="secondary"
                        onClick={() => void handleWorkspaceSync(selectedWorkspace.id)}
                        disabled={
                          repositorySync.isSyncing ||
                          workspaceActiveProjects.length === 0 ||
                          selectedWorkspace.status === "archived"
                        }
                      >
                        <RefreshCw className={`h-4 w-4 ${repositorySync.isSyncing ? "animate-spin" : ""}`} />
                        {repositorySync.isSyncing ? "Syncing..." : "Sync"}
                      </Button>
                    </div>
                  </div>

                  {workspaceDiscoveries.length > 0 ? (
                    <WorkspaceDiscoveryList
                      discoveries={workspaceDiscoveries}
                      selectedRepoPaths={selectedRepoPaths}
                      onToggle={toggleDiscovery}
                      onIgnore={(repoPath) => ignoreWorkspaceMutation.mutate(repoPath)}
                      onUnignore={(repoPath) => unignoreWorkspaceMutation.mutate(repoPath)}
                    />
                  ) : (
                    <div className="rounded-xl border border-dashed border-white/10 bg-white/[0.025] p-3 text-xs leading-5 text-slate-500">
                      Scan this workspace to review repositories.
                    </div>
                  )}

                  <div className="grid gap-2">
                    <Button
                      variant="primary"
                      className="w-full whitespace-nowrap"
                      onClick={() => importWorkspaceMutation.mutate()}
                      disabled={
                        importWorkspaceMutation.isPending ||
                        selectedWorkspace.status === "archived" ||
                        workspaceDiscoveries.filter(
                          (repo) =>
                            selectedRepoPaths.has(repo.repoPath) &&
                            (repo.status === "new" || repo.status === "archived"),
                        ).length === 0
                      }
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      Import / Restore
                    </Button>
                    {selectedWorkspace.status === "archived" ? (
                      <Button
                        variant="secondary"
                        className="w-full"
                        onClick={() => restoreWorkspaceMutation.mutate(selectedWorkspace.id)}
                        disabled={restoreWorkspaceMutation.isPending}
                      >
                        <ArchiveRestore className="h-4 w-4" />
                        {restoreWorkspaceMutation.isPending ? "Restoring..." : "Restore"}
                      </Button>
                    ) : (
                      <Button
                        variant="ghost"
                        className="w-full"
                        onClick={() => archiveWorkspaceMutation.mutate(selectedWorkspace.id)}
                        disabled={archiveWorkspaceMutation.isPending}
                      >
                        <Archive className="h-4 w-4" />
                        Archive
                      </Button>
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          </Panel>

          <Panel className="p-4">
            <h2 className="mb-4 text-sm font-semibold text-slate-100">
              Repository Categories
            </h2>
            {categoryQuery.isLoading ? (
              <div className="flex h-40 items-center justify-center">
                <RefreshCw className="h-5 w-5 animate-spin text-slate-500" />
              </div>
            ) : (
              <div className="flex flex-col items-center gap-4">
                <DonutChart data={categories} size={120} strokeWidth={16} />
                <CategoryLegend data={categories} total={totalProjects} />
              </div>
            )}
          </Panel>

          <Panel className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-100">
                Status Summary
              </h2>
            </div>
            <div className="space-y-2">
              <StatusRow
                label="Active"
                count={activeProjects.length}
                dotColor="bg-emerald-400"
              />
              <StatusRow
                label="Archived"
                count={archivedProjects.length}
                dotColor="bg-slate-400"
              />
              <StatusRow
                label="Maintenance"
                count={0}
                dotColor="bg-orange-400"
              />
            </div>
            <button
              type="button"
              onClick={showArchivedProjects}
              className="mt-3 flex w-full items-center justify-between rounded-xl border border-white/8 bg-slate-950/35 px-3 py-2 text-xs text-slate-400 transition-colors hover:bg-white/5 hover:text-slate-300"
            >
              <span className="flex items-center gap-2">
                <Archive className="h-3.5 w-3.5" />
                View Archived Repositories
              </span>
              <ChevronDown className="h-3.5 w-3.5 -rotate-90" />
            </button>
          </Panel>

          <Panel className="p-4">
            <div className="mb-3 flex items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-100">
                Top Contributors
              </h2>
              <span className="text-[10px] text-slate-500">(This Week)</span>
            </div>
            {contributorsQuery.isLoading ? (
              <div className="flex h-32 items-center justify-center">
                <RefreshCw className="h-5 w-5 animate-spin text-slate-500" />
              </div>
            ) : (
              <ContributorsList contributors={contributorsQuery.data ?? []} />
            )}
          </Panel>

          <Panel className="p-4">
            <div className="mb-3 flex items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-100">Quick Actions</h2>
            </div>
            <button
              type="button"
              onClick={openCreateForm}
              className="flex w-full items-center gap-3 rounded-xl border border-blue-300/15 bg-blue-500/5 px-4 py-3 text-left transition-all duration-200 hover:border-blue-300/30 hover:bg-blue-500/10"
            >
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-blue-300/20 bg-blue-500/10 text-blue-200">
                <Plus className="h-4 w-4" />
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-100">Add Repository</p>
                <p className="text-xs text-slate-500">Register a new repository</p>
              </div>
            </button>
          </Panel>
        </div>
      </div>
      )}
    </div>
  );
}

function WorkspaceMetric({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: number;
  tone?: "default" | "success" | "warning";
}) {
  const toneClass = {
    default: "border-blue-300/15 bg-blue-500/10 text-blue-100",
    success: "border-emerald-300/15 bg-emerald-500/10 text-emerald-100",
    warning: "border-orange-300/15 bg-orange-500/10 text-orange-100",
  }[tone];

  return (
    <div className={`rounded-2xl border px-4 py-3 ${toneClass}`}>
      <p className="text-[10px] font-semibold uppercase tracking-[0.16em] opacity-70">
        {label}
      </p>
      <p className="mt-2 text-2xl font-semibold text-white">{value}</p>
    </div>
  );
}

function FilterSelect({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <Select
      value={value}
      onChange={onChange}
      options={options.map((opt) => ({
        value: opt.value,
        label: opt.label,
        icon: LayoutGrid,
      }))}
      size="sm"
    />
  );
}

const classificationOptions = [
  { value: "unclassified", label: "Unclassified" },
  { value: "work", label: "Work" },
  { value: "personal", label: "Personal" },
];

function classificationLabel(value: "work" | "personal" | "unclassified") {
  return value === "work" ? "Work" : value === "personal" ? "Personal" : "Unclassified";
}

function StatusRow({
  label,
  count,
  dotColor,
}: {
  label: string;
  count: number;
  dotColor: string;
}) {
  return (
    <div className="flex items-center justify-between rounded-xl border border-white/8 bg-slate-950/35 px-3 py-2 text-xs">
      <span className="flex items-center gap-2 text-slate-400">
        <span className={`h-1.5 w-1.5 rounded-full ${dotColor}`} />
        {label}
      </span>
      <span className="font-semibold text-white">{count}</span>
    </div>
  );
}

function ProjectListSkeleton() {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {[0, 1, 2, 3, 4, 5].map((item) => (
        <div
          key={item}
          className="h-48 animate-pulse rounded-2xl border border-white/8 bg-white/[0.035]"
        />
      ))}
    </div>
  );
}

function EmptyProjects({
  title,
  message,
  actionLabel,
  onAction,
  tone = "default",
}: {
  title: string;
  message: string;
  actionLabel: string;
  onAction: () => void;
  tone?: "default" | "error";
}) {
  const Icon = tone === "error" ? AlertCircle : FolderKanban;

  return (
    <div className="flex min-h-[260px] items-center justify-center rounded-xl border border-dashed border-white/10 bg-slate-950/35 px-4 py-10 text-center lg:min-h-[320px]">
      <div>
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-blue-300/20 bg-blue-500/15 text-blue-200 shadow-lg shadow-blue-500/10">
          <Icon className="h-5 w-5" />
        </div>
        <h2 className="text-base font-semibold text-white">{title}</h2>
        <p className="mx-auto mt-1.5 max-w-sm text-xs leading-5 text-slate-400">
          {message}
        </p>
        <Button variant="primary" className="mt-4" onClick={onAction}>
          <Plus className="h-4 w-4" />
          {actionLabel}
        </Button>
      </div>
    </div>
  );
}

function TextField({
  label,
  error,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  error?: string;
}) {
  return (
    <label className="grid gap-2 text-xs font-semibold text-slate-300">
      {label}
      <input
        className="h-10 rounded-xl border border-white/10 bg-slate-950/75 px-3 text-sm text-slate-100 outline-none transition placeholder:text-slate-600 focus:border-blue-300/50 focus:ring-2 focus:ring-blue-500/15"
        {...props}
      />
      {error ? <span className="text-[11px] text-red-300">{error}</span> : null}
    </label>
  );
}

function WorkspaceDiscoveryList({
  discoveries,
  selectedRepoPaths,
  onToggle,
  onIgnore,
  onUnignore,
}: {
  discoveries: WorkspaceRepoDiscovery[];
  selectedRepoPaths: Set<string>;
  onToggle: (repoPath: string) => void;
  onIgnore: (repoPath: string) => void;
  onUnignore: (repoPath: string) => void;
}) {
  return (
    <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
      {discoveries.map((repo) => {
        const isImportable = repo.status === "new" || repo.status === "archived";
        const isSelected = selectedRepoPaths.has(repo.repoPath);

        return (
          <div
            key={repo.repoPath}
            className="rounded-xl border border-white/8 bg-slate-950/45 p-3"
          >
            <div className="flex items-start gap-3">
              <button
                type="button"
                disabled={!isImportable}
                onClick={() => onToggle(repo.repoPath)}
                className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                  isSelected
                    ? "border-blue-300/60 bg-blue-500 text-white"
                    : "border-white/15 bg-slate-950"
                } disabled:opacity-40`}
                aria-label={`Select ${repo.suggestedName}`}
              >
                {isSelected ? <CheckCircle2 className="h-3.5 w-3.5" /> : null}
              </button>

              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-sm font-semibold text-slate-100">
                    {repo.suggestedName}
                  </p>
                  <span
                    className={`shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                      repo.status === "new"
                        ? "border-blue-300/20 bg-blue-500/10 text-blue-200"
                        : repo.status === "archived"
                          ? "border-orange-300/20 bg-orange-500/10 text-orange-200"
                        : repo.status === "imported"
                          ? "border-emerald-300/20 bg-emerald-500/10 text-emerald-200"
                          : "border-slate-300/15 bg-slate-500/10 text-slate-300"
                    }`}
                  >
                    {repo.status}
                  </span>
                </div>
                <p className="mt-1 truncate text-[11px] text-slate-500">
                  {repo.relativePath}
                </p>
                {repo.githubUrl ? (
                  <p className="mt-1 truncate text-[11px] text-blue-200/80">
                    {repo.githubUrl.replace(/^https?:\/\//, "")}
                    {repo.githubAccountUsername ? ` via ${repo.githubAccountUsername}` : ""}
                  </p>
                ) : null}
                {repo.projectName ? (
                  <p className={`mt-1 text-[11px] ${repo.status === "archived" ? "text-orange-200" : "text-emerald-300/80"}`}>
                    {repo.status === "archived"
                      ? `Already exists as archived repository "${repo.projectName}". Select it and import to reactivate it.`
                      : `Imported as ${repo.projectName}`}
                  </p>
                ) : null}
              </div>
            </div>

            <div className="mt-2 flex justify-end">
              {repo.status === "ignored" ? (
                <button
                  type="button"
                  onClick={() => onUnignore(repo.repoPath)}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-blue-200 hover:bg-blue-500/10"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Restore
                </button>
              ) : repo.status === "new" ? (
                <button
                  type="button"
                  onClick={() => onIgnore(repo.repoPath)}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-slate-400 hover:bg-white/8 hover:text-slate-200"
                >
                  <EyeOff className="h-3.5 w-3.5" />
                  Ignore
                </button>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

async function invalidateProjectViews(queryClient: QueryClient) {
  await queryClient.invalidateQueries({ queryKey: ["projects"] });
  await queryClient.invalidateQueries({ queryKey: ["projectStats"] });
  await queryClient.invalidateQueries({ queryKey: ["categoryDistribution"] });
  await queryClient.invalidateQueries({ queryKey: ["recentCommits"] });
  await queryClient.invalidateQueries({ queryKey: ["topContributors"] });
  await queryClient.invalidateQueries({ queryKey: ["dashboard-stats"] });
  await queryClient.invalidateQueries({ queryKey: ["dashboard-activity-hours"] });
  await queryClient.invalidateQueries({ queryKey: ["dashboard-breakdown"] });
  await queryClient.invalidateQueries({ queryKey: ["activity"] });
  await queryClient.invalidateQueries({ queryKey: ["reports"] });
}

function toMessage(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong.";
}

function buildRepositorySearchText(project: Project, workspaceName?: string | null) {
  return normalizeRepositorySearchText(
    [
      project.name,
      project.description,
      project.repoPath,
      project.githubUrl,
      project.projectType,
      project.workspaceRelativePath,
      workspaceName,
      project.workspaceId ? "workspace" : "personal",
      project.classification,
      project.status,
      project.createdAt,
      project.updatedAt,
    ]
      .filter(Boolean)
      .join(" "),
  );
}

function normalizeRepositorySearchText(value: string) {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[_-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
