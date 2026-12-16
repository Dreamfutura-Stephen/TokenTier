import React from 'react';

interface IconProps {
  size?: number;
  className?: string;
}

interface BrandIconProps extends IconProps {
  alt: string;
  src: string;
}

const BrandImageIcon: React.FC<BrandIconProps> = ({ src, alt, size = 24, className }) => (
  <img
    src={src}
    width={size}
    height={size}
    className={`provider-brand-image ${className || ''}`.trim()}
    alt={alt}
    loading="lazy"
    decoding="async"
    style={{ objectFit: 'contain', display: 'block' }}
  />
);

export const OpenAIIcon: React.FC<IconProps> = (props) => (
  <svg
    width={props.size ?? 24}
    height={props.size ?? 24}
    viewBox="0 0 41 41"
    fill="none"
    className={props.className}
    aria-label="OpenAI"
    role="img"
  >
    <path
      d="M37.5324 16.8707C37.9808 15.5241 38.1363 14.0974 37.9886 12.6859C37.8409 11.2744 37.3934 9.91076 36.676 8.68622C35.6126 6.83404 33.9882 5.3676 32.0373 4.4985C30.0864 3.62941 27.9098 3.40259 25.8215 3.85078C24.8796 2.7893 23.7219 1.94125 22.4257 1.36341C21.1295 0.785575 19.7249 0.491269 18.3058 0.500197C16.1708 0.495044 14.0893 1.16803 12.3614 2.42214C10.6335 3.67624 9.34853 5.44666 8.6917 7.47815C7.30085 7.76286 5.98686 8.3414 4.8377 9.17505C3.68854 10.0087 2.73073 11.0782 2.02839 12.312C0.956464 14.1591 0.498905 16.2988 0.721698 18.4228C0.944492 20.5467 1.83612 22.5449 3.268 24.1293C2.81966 25.4759 2.66413 26.9026 2.81182 28.3141C2.95951 29.7256 3.40701 31.0892 4.12437 32.3138C5.18791 34.1659 6.8123 35.6322 8.76321 36.5013C10.7141 37.3704 12.8907 37.5973 14.9789 37.1492C15.9208 38.2107 17.0786 39.0587 18.3747 39.6366C19.6709 40.2144 21.0755 40.5087 22.4946 40.4998C24.6307 40.5054 26.7133 39.8321 28.4418 38.5772C30.1704 37.3223 31.4556 35.5506 32.1119 33.5179C33.5027 33.2332 34.8167 32.6547 35.9659 31.821C37.115 30.9874 38.0728 29.9178 38.7752 28.684C39.8458 26.8371 40.3023 24.6979 40.0789 22.5748C39.8556 20.4517 38.9639 18.4544 37.5324 16.8707ZM22.4978 37.8849C20.7443 37.8874 19.0459 37.2733 17.6994 36.1501C17.7601 36.117 17.8666 36.0586 17.936 36.0161L25.9004 31.4156C26.1003 31.3019 26.2663 31.137 26.3813 30.9378C26.4964 30.7386 26.5563 30.5124 26.5549 30.2825V19.0542L29.9213 20.998C29.9389 21.0068 29.9541 21.0198 29.9656 21.0359C29.977 21.052 29.9842 21.0707 29.9867 21.0902V30.3889C29.9842 32.375 29.1946 34.2791 27.7909 35.6841C26.3872 37.0892 24.4838 37.8806 22.4978 37.8849ZM6.39227 31.0064C5.51397 29.4888 5.19742 27.7107 5.49804 25.9832C5.55718 26.0187 5.66048 26.0818 5.73461 26.1244L13.699 30.7248C13.8975 30.8408 14.1233 30.902 14.3532 30.902C14.583 30.902 14.8088 30.8408 15.0073 30.7248L24.731 25.1103V28.9979C24.7321 29.0177 24.7283 29.0376 24.7199 29.0556C24.7115 29.0736 24.6988 29.0893 24.6829 29.1012L16.6317 33.7497C14.9096 34.7416 12.8643 35.0097 10.9447 34.4954C9.02506 33.9811 7.38785 32.7263 6.39227 31.0064ZM4.29707 13.6194C5.17156 12.0998 6.55279 10.9364 8.19885 10.3327C8.19885 10.4013 8.19491 10.5228 8.19491 10.6071V19.808C8.19351 20.0378 8.25334 20.2638 8.36823 20.4629C8.48312 20.6619 8.64893 20.8267 8.84863 20.9404L18.5723 26.5542L15.206 28.4979C15.1894 28.5089 15.1703 28.5155 15.1505 28.5173C15.1307 28.5191 15.1107 28.516 15.0924 28.5082L7.04046 23.8557C5.32135 22.8601 4.06716 21.2235 3.55289 19.3046C3.03862 17.3858 3.30624 15.3413 4.29707 13.6194ZM31.955 20.0556L22.2312 14.4411L25.5976 12.4981C25.6142 12.4872 25.6333 12.4805 25.6531 12.4787C25.6729 12.4769 25.6928 12.4801 25.7111 12.4879L33.7631 17.1364C34.9967 17.849 36.0017 18.8982 36.6606 20.1613C37.3194 21.4244 37.6047 22.849 37.4832 24.2684C37.3617 25.6878 36.8382 27.0432 35.9743 28.1759C35.1103 29.3086 33.9415 30.1717 32.6047 30.6641C32.6047 30.5947 32.6047 30.4733 32.6047 30.3889V21.188C32.6066 20.9586 32.5474 20.7328 32.4332 20.5338C32.319 20.3348 32.154 20.1698 31.955 20.0556ZM35.3055 15.0128C35.2464 14.9765 35.1431 14.9142 35.069 14.8717L27.1045 10.2712C26.906 10.1554 26.6803 10.0943 26.4504 10.0943C26.2206 10.0943 25.9948 10.1554 25.7963 10.2712L16.0726 15.8858V11.9982C16.0715 11.9783 16.0753 11.9585 16.0837 11.9405C16.0921 11.9225 16.1048 11.9068 16.1207 11.8949L24.1719 7.25025C25.4053 6.53903 26.8158 6.19376 28.2383 6.25482C29.6608 6.31589 31.0364 6.78077 32.2044 7.59508C33.3723 8.40939 34.2842 9.53945 34.8334 10.8531C35.3826 12.1667 35.5464 13.6095 35.3055 15.0128ZM14.2424 21.9419L10.8752 19.9981C10.8576 19.9893 10.8423 19.9763 10.8309 19.9602C10.8195 19.9441 10.8122 19.9254 10.8098 19.9058V10.6071C10.8107 9.18295 11.2173 7.78848 11.9819 6.58696C12.7466 5.38544 13.8377 4.42659 15.1275 3.82264C16.4173 3.21869 17.8524 2.99464 19.2649 3.1767C20.6775 3.35876 22.0089 3.93941 23.1034 4.85067C23.0427 4.88379 22.937 4.94215 22.8668 4.98473L14.9024 9.58517C14.7025 9.69878 14.5366 9.86356 14.4215 10.0626C14.3065 10.2616 14.2466 10.4877 14.2479 10.7175L14.2424 21.9419ZM16.071 17.9991L20.4018 15.4978L24.7325 17.9975V22.9985L20.4018 25.4983L16.071 22.9985V17.9991Z"
      fill="currentColor"
    />
  </svg>
)

export const AnthropicIcon: React.FC<IconProps> = (props) => (
  <svg
    width={props.size ?? 24}
    height={props.size ?? 24}
    viewBox="0 0 35 24"
    fill="none"
    className={props.className}
    aria-label="Anthropic"
    role="img"
  >
    <path d="M24.5475 0H19.3384L28.8374 24H34.0465L24.5475 0Z" fill="currentColor" />
    <path d="M9.49897 0L0 24H5.31125L7.25395 18.96H17.1914L19.1341 24H24.4454L14.9464 0H9.49897ZM8.97193 14.5029L12.2227 6.06857L15.4735 14.5029H8.97193Z" fill="currentColor" />
  </svg>
)

export const GeminiIcon: React.FC<IconProps> = (props) => (
  <BrandImageIcon {...props} src="/icons/providers/gemini.svg" alt="Google Gemini" />
)

export const DeepSeekIcon: React.FC<IconProps> = (props) => (
  <BrandImageIcon {...props} src="/icons/providers/deepseek.png" alt="DeepSeek" />
)

// Moonshot/Kimi Logo — light gray #C0C0C0
export const MoonshotIcon: React.FC<IconProps> = ({ size = 24, className }) => (
  <svg width={size} height={size} viewBox="0 0 200 200" fill="none" className={className}>
    <path d="M100 20C55.817 20 20 55.817 20 100s35.817 80 80 80c29.14 0 54.647-15.612 68.72-38.956-6.255 1.822-12.87 2.803-19.72 2.803-39.765 0-72-32.235-72-72 0-22.114 9.95-41.927 25.654-55.327A79.65 79.65 0 00100 20z" fill="#C0C0C0"/>
  </svg>
);

// tokentier Logo — green #005f2e
export const TokenTierIcon: React.FC<IconProps> = ({ size = 24, className }) => (
  <svg width={size} height={size} viewBox="0 0 32 32" fill="none" className={className}>
    <rect width="32" height="32" rx="8" fill="#005f2e"/>
    <path d="M6 16C6 11.5817 9.5817 8 14 8H18C22.4183 8 26 11.5817 26 16C26 20.4183 22.4183 24 18 24H14C9.5817 24 6 20.4183 6 16Z" fill="white" fillOpacity="0.95"/>
    <path d="M12 12L20 20M20 12L12 20" stroke="#005f2e" strokeWidth="2" strokeLinecap="round"/>
    <circle cx="16" cy="16" r="8" stroke="#005f2e" strokeWidth="2" fill="none"/>
  </svg>
);

// MiniMax Logo — brand blue #1A6DFF "M" mark
export const MinimaxIcon: React.FC<IconProps> = ({ size = 24, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className}>
    <path d="M3 18V6l4.5 6 4.5-6v12M16 6v12M16 6l5 6-5 6" stroke="#1A6DFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
);

// GLM (ZhipuAI) Logo — purple #7C3AED
export const GLMIcon: React.FC<IconProps> = ({ size = 24, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className}>
    <rect x="2" y="2" width="20" height="20" rx="6" fill="#7C3AED"/>
    <text x="12" y="17" fontSize="11" textAnchor="middle" fill="white" fontFamily="-apple-system, sans-serif" fontWeight="800">GLM</text>
  </svg>
);

// Azure Logo — blue #0078D4
export const AzureIcon: React.FC<IconProps> = ({ size = 24, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className}>
    <path d="M5.5 19.5L12 4.5L18.5 19.5H5.5Z" fill="#0078D4"/>
    <path d="M12 4.5L22 19.5H12L5.5 19.5L12 4.5Z" fill="url(#azureGrad)"/>
    <defs>
      <linearGradient id="azureGrad" x1="12" y1="4.5" x2="12" y2="19.5">
        <stop offset="0%" stopColor="#0078D4"/>
        <stop offset="100%" stopColor="#005A9E"/>
      </linearGradient>
    </defs>
  </svg>
);

// Qwen Logo — orange gradient
export const QwenIcon: React.FC<IconProps> = ({ size = 24, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className}>
    <rect width="24" height="24" rx="6" fill="url(#qwenGrad)"/>
    <path d="M7 12H17M12 7V17" stroke="white" strokeWidth="2" strokeLinecap="round"/>
    <defs>
      <linearGradient id="qwenGrad" x1="0" y1="0" x2="24" y2="24">
        <stop offset="0%" stopColor="#FF6A00"/>
        <stop offset="100%" stopColor="#FF8E53"/>
      </linearGradient>
    </defs>
  </svg>
);

// Local/Ollama Logo
export const LocalIcon: React.FC<IconProps> = ({ size = 24, className }) => (
  <svg width={size} height={size} viewBox="0 0 48 48" fill="none" className={className}>
    <rect x="6" y="12" width="36" height="26" rx="3" stroke="#D7DDE0" strokeWidth="3"/>
    <path d="M16 38v4M32 38v4M12 42h24" stroke="#D7DDE0" strokeWidth="3" strokeLinecap="round"/>
    <circle cx="17" cy="25" r="3" fill="#D7DDE0"/>
    <circle cx="24" cy="25" r="3" fill="#D7DDE0"/>
    <circle cx="31" cy="25" r="3" fill="#D7DDE0"/>
  </svg>
);

const monograms: Record<string, string> = {
  stepfun: 'S', mimo: 'Mi', xai: 'xAI', mistral: 'M', doubao: '豆', byteplus: 'B+', ernie: '文', hunyuan: '混', cohere: 'C',
}

// Provider Icon Map Component
export const ProviderIcon: React.FC<{ providerId: string; size?: number; className?: string }> = ({
  providerId,
  size = 24,
  className = ''
}) => {
  const iconClass = className;

  if (Object.hasOwn(monograms, providerId)) {
    return <svg width={size} height={size} viewBox="0 0 28 28" className={iconClass} aria-hidden="true">
      <rect width="28" height="28" rx="8" fill="currentColor" opacity="0.09" />
      <text x="14" y="19" fontSize="13" fontWeight="700" textAnchor="middle" fill="currentColor">{monograms[providerId]}</text>
    </svg>
  }

  switch (providerId) {
    case 'openai':
      return <OpenAIIcon size={size} className={iconClass} />;
    case 'anthropic':
      return <AnthropicIcon size={size} className={iconClass} />;
    case 'google':
    case 'gemini':
      return <GeminiIcon size={size} className={iconClass} />;
    case 'azure':
      return <AzureIcon size={size} className={iconClass} />;
    case 'deepseek':
      return <DeepSeekIcon size={size} className={iconClass} />;
    case 'kimi':
    case 'moonshot':
      return <MoonshotIcon size={size} className={iconClass} />;
    case 'tokennet':
      return <TokenTierIcon size={size} className={iconClass} />;
    case 'minimax-cn':
    case 'minimax':
      return <MinimaxIcon size={size} className={iconClass} />;
    case 'zai':
    case 'glm':
      return <GLMIcon size={size} className={iconClass} />;
    case 'qwen-intl':
    case 'qwen':
      return <QwenIcon size={size} className={iconClass} />;
    case 'local':
      return <LocalIcon size={size} className={iconClass} />;
    default:
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={iconClass}>
          <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2"/>
          <path d="M12 7v6l4 2" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
        </svg>
      );
  }
};

export default ProviderIcon;
