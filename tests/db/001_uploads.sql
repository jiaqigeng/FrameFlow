\set ON_ERROR_STOP on
BEGIN;

DO $test$
DECLARE
    owner_a uuid;
    owner_b uuid;
    subject_a text := gen_random_uuid()::text;
    issuer text := 'https://identity.example.test';
    video uuid;
    upload_id uuid;
    source_key text;
    source_version text := 'verified-object-version';
    indexing_job uuid;
    invalid_version text;
    inserted integer;
BEGIN
    IF ('[1,2]'::vector <-> '[4,6]'::vector) <> 5 THEN
        RAISE EXCEPTION 'pgvector distance check failed';
    END IF;

    INSERT INTO users (auth_issuer, auth_subject)
    VALUES (issuer, subject_a) RETURNING id INTO owner_a;

    BEGIN
        INSERT INTO users (auth_issuer, auth_subject) VALUES (issuer, subject_a);
        RAISE EXCEPTION 'A single external identity received two local users';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;

    -- Two identity providers can legitimately issue the same subject.
    INSERT INTO users (auth_issuer, auth_subject)
    VALUES ('https://second-issuer.example.test', subject_a) RETURNING id INTO owner_b;
    INSERT INTO videos (owner_id, file_name)
    VALUES (owner_a, 'fixture.mp4') RETURNING id INTO video;

    BEGIN
        INSERT INTO upload_sessions (owner_id, video_id, bucket_name, expected_size_bytes, expires_at)
        VALUES (owner_b, video, 'fixture-bucket', 100, now() + interval '1 hour');
        RAISE EXCEPTION 'A different owner opened a session for this video';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;

    INSERT INTO upload_sessions (owner_id, video_id, bucket_name, expected_size_bytes, expires_at)
    VALUES (owner_a, video, 'fixture-bucket', 100, now() + interval '1 hour')
    RETURNING id, object_key INTO upload_id, source_key;

    IF source_key IS DISTINCT FROM format('owners/%s/uploads/%s/source', owner_a, upload_id) THEN
        RAISE EXCEPTION 'The generated upload key does not match the owner and upload session';
    END IF;

    BEGIN
        INSERT INTO upload_sessions (owner_id, video_id, bucket_name, expected_size_bytes, expires_at)
        VALUES (owner_a, video, 'fixture-bucket', 100, now() + interval '1 hour');
        RAISE EXCEPTION 'A second session was created for the same video';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;

    BEGIN
        INSERT INTO jobs (upload_session_id, source_version_id) VALUES (upload_id, source_version);
        RAISE EXCEPTION 'A job was created before the upload was verified';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;

    BEGIN
        UPDATE upload_sessions SET completed_at = clock_timestamp() WHERE id = upload_id;
        RAISE EXCEPTION 'An upload was completed without a verified size and version';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    BEGIN
        UPDATE upload_sessions SET completed_at = clock_timestamp(), object_version_id = source_version,
            verified_size_bytes = 101 WHERE id = upload_id;
        RAISE EXCEPTION 'Completion accepted the wrong object size';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    FOREACH invalid_version IN ARRAY ARRAY['', 'null'] LOOP
        BEGIN
            UPDATE upload_sessions SET completed_at = clock_timestamp(), object_version_id = invalid_version,
                verified_size_bytes = 100 WHERE id = upload_id;
            RAISE EXCEPTION 'Completion accepted invalid object version "%"', invalid_version;
        EXCEPTION WHEN check_violation THEN NULL;
        END;
    END LOOP;

    UPDATE upload_sessions SET completed_at = clock_timestamp(), object_version_id = source_version,
        verified_size_bytes = 100 WHERE id = upload_id;

    BEGIN
        INSERT INTO jobs (upload_session_id, source_version_id) VALUES (upload_id, 'other-version');
        RAISE EXCEPTION 'A job referenced another version of the uploaded video';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;

    INSERT INTO jobs (upload_session_id, source_version_id)
    VALUES (upload_id, source_version) RETURNING id INTO indexing_job;

    BEGIN
        UPDATE upload_sessions SET object_version_id = 'replacement-version' WHERE id = upload_id;
        RAISE EXCEPTION 'The verified source version changed after a job referenced it';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;

    -- A retried completion keeps the original job available for publication.
    INSERT INTO jobs (upload_session_id, source_version_id) VALUES (upload_id, source_version)
    ON CONFLICT (upload_session_id) DO NOTHING;
    GET DIAGNOSTICS inserted = ROW_COUNT;
    IF inserted <> 0 OR NOT EXISTS (
        SELECT FROM jobs WHERE id = indexing_job AND status = 'pending' AND published_at IS NULL
    ) THEN
        RAISE EXCEPTION 'Retry created a second job or lost the unpublished job';
    END IF;

    UPDATE jobs SET published_at = clock_timestamp() WHERE id = indexing_job;
    IF NOT EXISTS (
        SELECT FROM jobs WHERE id = indexing_job AND status = 'pending' AND published_at IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'Queue publication did not preserve the pending worker status';
    END IF;
END
$test$;

ROLLBACK;
