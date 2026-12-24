import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { InteractiveAssistantPreview } from "@/components/landing/interactive-preview";
import LandingPage from "@/app/page";
import { ThemeProvider } from "@/components/theme-provider";
import { AuthProvider } from "@/lib/auth-context";

describe("Kovra AI Landing Page & Interactive Preview", () => {
  it("renders Kovra AI headline, tagline, and major sections", () => {
    render(
      <ThemeProvider>
        <AuthProvider>
          <LandingPage />
        </AuthProvider>
      </ThemeProvider>
    );
    expect(screen.getAllByText(/Your Organization's Intelligence/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Built for real production RAG/i)).toBeInTheDocument();
    expect(screen.getByText(/Hybrid retrieval fused with Reciprocal Rank Fusion/i)).toBeInTheDocument();
    expect(screen.getByText(/Enterprise-grade isolation by default/i)).toBeInTheDocument();
    expect(screen.getByText(/Frequently asked questions/i)).toBeInTheDocument();
  });

  it("switches demo questions inside the interactive AI preview", () => {
    render(<InteractiveAssistantPreview />);
    expect(screen.getAllByText(/Severity 1/i).length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByRole("button", { name: "RAG Pipeline" }));
    expect(screen.getAllByText(/800-character chunks/i).length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByRole("button", { name: "RBAC & Access" }));
    expect(screen.getAllByText(/PostgreSQL Row Level Security/i).length).toBeGreaterThanOrEqual(1);
  });
});
