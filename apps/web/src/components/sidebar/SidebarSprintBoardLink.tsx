import { Link, useLocation } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { memo } from "react";

import { observeVisibleAnimation } from "../../lib/visibleAnimation";
import oracle from "../sprintBoard/woodland/oracle.webp";
import { useSidebarMobile } from "../ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

/**
 * Fork feature: a block above the thread list holding one link, to the current sprint board.
 */
export const SidebarSprintBoardLink = memo(function SidebarSprintBoardLink() {
  const gt = useGT();
  const label = gt`Sprint board`;
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const active = useLocation({
    select: (location) => /^\/sprint-board\/?$/.test(location.pathname),
  });
  return (
    <div className="mb-2" data-testid="sidebar-sprint-board-block">
      <Tooltip>
        <TooltipTrigger
          render={
            <Link
              to="/sprint-board"
              aria-label={label}
              aria-current={active ? "page" : undefined}
              className="woodland-oracle relative flex justify-center rounded-xl outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              onClick={() => {
                if (isMobile) setOpenMobile(false);
              }}
            />
          }
        >
          <span
            aria-hidden
            ref={observeVisibleAnimation}
            className="oracle-art pointer-events-none relative block aspect-6/7"
          >
            <img alt="" draggable={false} className="size-full" src={oracle} />
            <span className="oracle-mist" />
            <span className="oracle-spark" />
            <span className="oracle-spark" />
            <span className="oracle-spark" />
            <span className="oracle-spark" />
          </span>
        </TooltipTrigger>
        <TooltipPopup side="right">{label}</TooltipPopup>
      </Tooltip>
    </div>
  );
});
