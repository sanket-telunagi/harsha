import * as React from "react";
import { cn } from "@/lib/utils";

interface AvatarContextType {
  imageLoaded: boolean;
  setImageLoaded: (loaded: boolean) => void;
  hasError: boolean;
  setHasError: (error: boolean) => void;
}

const AvatarContext = React.createContext<AvatarContextType | null>(null);

export interface AvatarProps extends React.HTMLAttributes<HTMLDivElement> {
  size?: "xs" | "sm" | "md" | "lg" | "xl";
}

const sizeClasses = {
  xs: "size-20 text-[11px]",
  sm: "size-28 text-caption",
  md: "size-36 text-label",
  lg: "size-44 text-body",
  xl: "size-56 text-heading",
};

export const Avatar = React.forwardRef<HTMLDivElement, AvatarProps>(
  ({ className, size = "md", children, ...props }, ref) => {
    const [imageLoaded, setImageLoaded] = React.useState(false);
    const [hasError, setHasError] = React.useState(false);

    return (
      <AvatarContext.Provider value={{ imageLoaded, setImageLoaded, hasError, setHasError }}>
        <div
          ref={ref}
          className={cn(
            "relative flex shrink-0 overflow-hidden rounded-full border border-line bg-subtle select-none items-center justify-center font-medium text-secondary",
            sizeClasses[size],
            className,
          )}
          {...props}
        >
          {children}
        </div>
      </AvatarContext.Provider>
    );
  },
);
Avatar.displayName = "Avatar";

export interface AvatarImageProps extends React.ImgHTMLAttributes<HTMLImageElement> {}

export const AvatarImage = React.forwardRef<HTMLImageElement, AvatarImageProps>(
  ({ className, src, alt = "Avatar", onLoad, onError, ...props }, ref) => {
    const context = React.useContext(AvatarContext);
    if (!context) throw new Error("AvatarImage must be used within Avatar");

    if (context.hasError || !src) return null;

    return (
      <img
        ref={ref}
        src={src}
        alt={alt}
        onLoad={(e) => {
          context.setImageLoaded(true);
          onLoad?.(e);
        }}
        onError={(e) => {
          context.setHasError(true);
          onError?.(e);
        }}
        className={cn(
          "aspect-square size-full object-cover transition-opacity duration-200",
          context.imageLoaded ? "opacity-100" : "opacity-0",
          className,
        )}
        {...props}
      />
    );
  },
);
AvatarImage.displayName = "AvatarImage";

export interface AvatarFallbackProps extends React.HTMLAttributes<HTMLDivElement> {}

export const AvatarFallback = React.forwardRef<HTMLDivElement, AvatarFallbackProps>(
  ({ className, children, ...props }, ref) => {
    const context = React.useContext(AvatarContext);
    if (!context) throw new Error("AvatarFallback must be used within Avatar");

    if (context.imageLoaded && !context.hasError) return null;

    return (
      <div
        ref={ref}
        className={cn(
          "flex size-full items-center justify-center rounded-full bg-subtle text-secondary font-medium uppercase",
          className,
        )}
        {...props}
      >
        {children}
      </div>
    );
  },
);
AvatarFallback.displayName = "AvatarFallback";
