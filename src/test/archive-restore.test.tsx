import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { ProjectCard } from "../components/ui/ProjectCard";
import { ProjectDetailHeader } from "../components/ui/ProjectDetailHeader";
import type { Project, ProjectStats } from "../types/project";

const baseProject: Project = {
  id: "project-1",
  name: "Sparc Website",
  description: "Marketing site",
  repoPath: "C:\\repo\\website",
  githubUrl: null,
  githubAccountId: null,
  projectType: "Client",
  workspaceId: null,
  workspaceRelativePath: null,
  classification: "work",
  status: "active",
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-02T00:00:00Z",
};

const stats: ProjectStats = {
  projectId: "project-1",
  projectName: "Sparc Website",
  commitsThisWeek: 12,
  lastSync: "2026-01-02T00:00:00Z",
  hoursTracked: 4.5,
};

function renderCard(project: Project) {
  const onArchive = vi.fn();
  const onRestore = vi.fn();
  const onEdit = vi.fn();

  render(
    <MemoryRouter>
      <ProjectCard
        project={project}
        stats={stats}
        onEdit={onEdit}
        onArchive={onArchive}
        onRestore={onRestore}
      />
    </MemoryRouter>,
  );

  return { onArchive, onRestore, onEdit };
}

function renderHeader(project: Project, isRestoring = false) {
  const onArchive = vi.fn();
  const onRestore = vi.fn();

  render(
    <MemoryRouter>
      <ProjectDetailHeader
        project={project}
        stats={stats}
        isSyncing={false}
        onSync={vi.fn()}
        onEdit={vi.fn()}
        onArchive={onArchive}
        onRestore={onRestore}
        isRestoring={isRestoring}
      />
    </MemoryRouter>,
  );

  return { onArchive, onRestore };
}

describe("archive and restore affordances", () => {
  it("archives an active project from the card", () => {
    const { onArchive } = renderCard(baseProject);

    fireEvent.click(screen.getByRole("button", { name: "Archive Sparc Website" }));

    expect(onArchive).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Restore Sparc Website" })).not.toBeInTheDocument();
  });

  it("restores an archived project from the card", () => {
    const { onRestore } = renderCard({ ...baseProject, status: "archived" });

    const restore = screen.getByRole("button", { name: "Restore Sparc Website" });
    expect(restore).toHaveTextContent("Restore");
    fireEvent.click(restore);

    expect(onRestore).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Archive Sparc Website" })).not.toBeInTheDocument();
  });

  it("disables the card restore action while it runs", () => {
    render(
      <MemoryRouter>
        <ProjectCard
          project={{ ...baseProject, status: "archived" }}
          stats={stats}
          onEdit={vi.fn()}
          onArchive={vi.fn()}
          onRestore={vi.fn()}
          isRestoring
        />
      </MemoryRouter>,
    );

    const restore = screen.getByRole("button", { name: "Restore Sparc Website" });
    expect(restore).toBeDisabled();
    expect(restore).toHaveTextContent("Restoring");
  });

  it("omits the restore action when no handler is supplied", () => {
    render(
      <MemoryRouter>
        <ProjectCard
          project={{ ...baseProject, status: "archived" }}
          stats={stats}
          onEdit={vi.fn()}
          onArchive={vi.fn()}
        />
      </MemoryRouter>,
    );

    expect(screen.getByRole("button", { name: /edit/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Restore Sparc Website" })).not.toBeInTheDocument();
  });

  it("replaces the header archive button with restore once archived", () => {
    const { onRestore } = renderHeader({ ...baseProject, status: "archived" });

    expect(screen.queryByRole("button", { name: /^archive$/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /restore/i }));

    expect(onRestore).toHaveBeenCalledTimes(1);
  });

  it("keeps archive in the header for active projects only", () => {
    const { onArchive } = renderHeader(baseProject);

    expect(screen.queryByRole("button", { name: /restore/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^archive$/i }));

    expect(onArchive).toHaveBeenCalledTimes(1);
  });

  it("shows restore progress in the header while the request runs", () => {
    renderHeader({ ...baseProject, status: "archived" }, true);

    const restore = screen.getByRole("button", { name: /restoring/i });
    expect(restore).toBeDisabled();
  });
});
