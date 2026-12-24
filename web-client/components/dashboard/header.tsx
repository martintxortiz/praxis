import { Notification, User, Wikis } from "@carbon/icons-react";
import Link from "next/link";
import { Suspense, type ButtonHTMLAttributes } from "react";
import { IconButton } from "@/components/ui/icon-button";
import { cn } from "@/lib/cn";
import { DASHBOARD_HOME } from "@/lib/nodes";
import { getNodes } from "@/lib/praxis-api";
import { FOCUS_RING } from "@/lib/ui";
import { ActiveItemTitle } from "./header-title";

function HeaderButton({
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={cn(
        "flex h-7 cursor-pointer items-center justify-center rounded-[2px] hover:bg-surface-hover",
        FOCUS_RING,
        className,
      )}
      {...props}
    />
  );
}

function BrandMark({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 800.52 865.63"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M237.79 356.35 C237.47 355.88 236.63 356.16 236.18 355.81 L234.79 351.98 C233.19 347.78 231.22 343.71 229.01 339.81 C223.21 329.57 214.28 320.19 203.79 314.72 C190.58 307.83 178.28 308.5 163.79 308.5 L0.79 308.5 L0.29 307.81 L0.29 241.81 C0.29 219.26 -0.62 196.2 0.79 173.88 L159.79 173.88 C166.2 173.88 172.42 173.37 178.79 174.53 C183.58 175.41 188.48 177.4 192.79 179.63 C229.67 198.71 239.29 257.57 240.29 294.81 C240.7 310.1 241 325.55 239.91 340.81 L238.92 355.81 L237.79 356.35 Z" />
      <path d="M237.79 509.28 C237.47 509.74 236.63 509.47 236.18 509.81 L234.79 513.65 C233.19 517.84 231.22 521.92 229.01 525.81 C223.21 536.06 214.28 545.44 203.79 550.91 C190.58 557.8 178.28 557.13 163.79 557.13 L0.79 557.13 L0.29 557.81 L0.29 623.81 C0.29 646.37 -0.62 669.43 0.79 691.75 L159.79 691.75 C166.2 691.75 172.42 692.26 178.79 691.09 C183.58 690.22 188.48 688.23 192.79 686 C229.67 666.91 239.29 608.06 240.29 570.81 C240.7 555.53 241 540.08 239.91 524.81 L238.92 509.81 L237.79 509.28 Z" />
      <path d="M0.47 363.81 C14.97 363.18 30.06 363.5 44.79 363.5 L165.79 363.54 C175.88 364.38 186.54 367.53 195.79 371.47 C208.67 376.96 221.36 385.76 229.03 397.81 C234.59 406.55 237.7 416.49 238.47 426.81 C240.62 455.52 227.49 478.36 201.79 491.29 C190.85 496.8 178.11 501.07 165.79 502.09 L44.79 502.13 C30.06 502.13 14.97 502.44 0.47 501.81 L0.47 363.81 Z" />
      <path d="M270.79 356.35 L270.16 355.81 L268.91 342.81 C267.67 329.9 267.46 316.78 267.56 303.81 C267.88 264.49 272.77 216.12 298.64 184.81 C306.6 175.17 317.44 169.55 327.79 163.05 L547.79 27.1 C558.74 20.21 574.53 9.08 585.79 4.39 C596.49 -0.06 613.32 -0.48 624.79 0.34 C651.93 2.27 681.13 15.9 697.95 37.81 C724.7 72.64 722.72 129 695.15 162.81 C686.8 173.05 675.11 179.99 663.79 185.86 L337.79 301.09 C324.86 305.67 311.96 309.3 300.79 317.66 C292.8 323.63 285.49 331.18 280.44 339.81 L275.46 349.81 L273.39 355.81 C272.8 356.26 271.05 356.05 270.79 356.35 Z" />
      <path d="M270.79 509.28 L270.16 509.81 L268.91 522.81 C267.67 535.73 267.46 548.85 267.56 561.81 C267.88 601.14 272.77 649.51 298.64 680.81 C306.6 690.46 317.44 696.07 327.79 702.58 L547.79 838.53 C558.74 845.42 574.53 856.55 585.79 861.23 C596.49 865.69 613.32 866.11 624.79 865.29 C651.93 863.35 681.13 849.72 697.95 827.81 C724.7 792.99 722.72 736.62 695.15 702.81 C686.8 692.58 675.11 685.64 663.79 679.77 L337.79 564.54 C324.86 559.96 311.96 556.32 300.79 547.97 C292.8 542 285.49 534.45 280.44 525.81 L275.46 515.81 L273.39 509.81 C272.8 509.37 271.05 509.57 270.79 509.28 Z" />
      <path d="M800.52 432.81 C800.27 441.97 799.69 450.99 797.15 459.81 C785.97 498.55 748.59 528.99 708.79 533.06 C700.57 533.9 692.03 533.6 683.79 533.24 L676.79 532.6 L675.79 533.3 L327.79 498.07 C304.24 494.17 281.31 479 273.35 455.81 C270.75 448.26 270.24 440.77 270.02 432.81 C270.24 424.86 270.75 417.37 273.35 409.81 C281.31 386.63 304.24 371.46 327.79 367.55 L675.79 332.33 L676.79 333.03 L683.79 332.39 C692.03 332.03 700.57 331.73 708.79 332.57 C748.59 336.64 785.97 367.08 797.15 405.81 C799.69 414.64 800.27 423.66 800.52 432.81 Z" />
    </svg>
  );
}

function HeaderTitle() {
  return (
    <ActiveItemTitle
      workspacesPromise={getNodes("Workspaces")}
      channelsPromise={getNodes("Channels")}
    />
  );
}

export function DashboardHeader() {
  return (
    <header className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-line pr-1">
      <div className="flex min-w-0 items-center">
        <div className="flex w-9 shrink-0 items-center justify-center">
          <Link
            href={DASHBOARD_HOME}
            aria-label="Praxis home"
            className={cn(
              "flex size-7 shrink-0 items-center justify-center rounded-[2px]",
              FOCUS_RING,
            )}
          >
            <BrandMark className="size-4 shrink-0 text-neutral-300" />
          </Link>
        </div>

        {/* <HeaderButton className="gap-1.5 px-2"> */}
          {/* PROJECTS PART DO NOT DELETE */}
          {/* <span className="text-sm text-neutral-500">NOUS</span> */}
          {/* <span className="text-xs text-neutral-600">/</span> */}
        {/* </HeaderButton> */}

        <Suspense fallback={null}>
          <HeaderTitle />
        </Suspense>
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        {/* TODO: replace the placeholder with a live UTC clock. */}
        <HeaderButton className="gap-1 px-2 font-mono text-[13px] text-neutral-300">
          <span>09:23</span>
          <span className="text-neutral-400">UTC</span>
        </HeaderButton>

        <IconButton icon={Notification} label="Notifications" />
        <IconButton icon={Wikis} label="Wikis" />
        <IconButton icon={User} label="Account" />
      </div>
    </header>
  );
}
