CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE public.users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    auth_issuer text NOT NULL CHECK (btrim(auth_issuer) <> ''),
    auth_subject text NOT NULL CHECK (btrim(auth_subject) <> ''),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (auth_issuer, auth_subject)
);

CREATE TABLE public.videos (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES public.users (id),
    file_name text NOT NULL CHECK (btrim(file_name) <> ''),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (owner_id, id)
);

CREATE TABLE public.upload_sessions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    video_id uuid NOT NULL UNIQUE,
    owner_id uuid NOT NULL,
    bucket_name text NOT NULL CHECK (btrim(bucket_name) <> ''),
    object_key text GENERATED ALWAYS AS (
        'owners/' || owner_id::text || '/uploads/' || id::text || '/source'
    ) STORED,
    expected_size_bytes bigint NOT NULL CHECK (expected_size_bytes > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
    completed_at timestamptz,
    object_version_id text,
    verified_size_bytes bigint,
    FOREIGN KEY (owner_id, video_id) REFERENCES public.videos (owner_id, id),
    UNIQUE (id, object_version_id),
    CONSTRAINT upload_completion_verified CHECK (
        (completed_at IS NULL AND object_version_id IS NULL AND verified_size_bytes IS NULL)
        OR
        (completed_at IS NOT NULL AND completed_at >= created_at
            AND object_version_id IS NOT NULL AND btrim(object_version_id) NOT IN ('', 'null')
            AND verified_size_bytes IS NOT NULL AND verified_size_bytes = expected_size_bytes)
    )
);

CREATE TABLE public.jobs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    upload_session_id uuid NOT NULL UNIQUE,
    source_version_id text NOT NULL,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'succeeded', 'failed')),
    created_at timestamptz NOT NULL DEFAULT now(),
    published_at timestamptz CHECK (published_at >= created_at),
    FOREIGN KEY (upload_session_id, source_version_id)
        REFERENCES public.upload_sessions (id, object_version_id)
);

-- The publisher can recover committed jobs that still need an SQS message.
CREATE INDEX jobs_awaiting_publication ON public.jobs (created_at, id)
    WHERE published_at IS NULL AND status = 'pending';
