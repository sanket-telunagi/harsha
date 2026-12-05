import {
  AlignLeft,
  BarChart2,
  Binary,
  Calendar,
  CheckSquare,
  CircleDot,
  Hash,
  Link2,
  List,
  Mail,
  Sparkles,
  Star,
  Tag,
  User,
} from "lucide-react";
import type { ColumnType } from "../types";

export function PropertyTypeIcon({
  type,
  className = "size-13 text-secondary",
}: {
  type: ColumnType;
  className?: string;
}) {
  switch (type) {
    case "text":
      return <AlignLeft className={className} />;
    case "number":
      return <Hash className={className} />;
    case "select":
      return <List className={className} />;
    case "multiSelect":
      return <Tag className={className} />;
    case "status":
      return <CircleDot className={className} />;
    case "sequence":
      return <Sparkles className={className} />;
    case "checkbox":
      return <CheckSquare className={className} />;
    case "date":
      return <Calendar className={className} />;
    case "url":
      return <Link2 className={className} />;
    case "email":
      return <Mail className={className} />;
    case "rating":
      return <Star className={className} />;
    case "progress":
      return <BarChart2 className={className} />;
    case "person":
      return <User className={className} />;
    case "json":
      return <Binary className={className} />;
  }
}
